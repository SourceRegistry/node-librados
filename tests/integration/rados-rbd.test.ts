import assert from "node:assert/strict";
import {once} from "node:events";
import {after, before, test} from "node:test";
import {capabilities, CephError, Cluster, RbdFeature, RbdMirrorMode, RbdSnapshotNamespaceType, RbdTrashSource} from "../../src-ts";

const enabled = process.env.CEPH_INTEGRATION === "1";
const pool = process.env.CEPH_TEST_POOL ?? `node-librados-${process.pid}`;
let cluster: Cluster;

before(async () => {
  if (!enabled) return;
  cluster = await Cluster.connect({
    clusterName: process.env.CEPH_CLUSTER ?? "ceph",
    userName: process.env.CEPH_CLIENT ?? "client.admin",
    configFile: process.env.CEPH_CONF ?? null,
  });
  await cluster.createPool(pool);
  await cluster.unsafeCommand({kind: "mon"}, {prefix: "osd pool application enable", pool, app: "rbd", yes_i_really_mean_it: true});
});

after(async () => {
  if (!enabled) return;
  await cluster.deletePool(pool, {confirm: pool}).catch(() => undefined);
  await cluster.close();
});

test("binary RADOS I/O, xattrs, omap, listing, and notifications", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  const payload = Buffer.from([0, 1, 2, 0, 255]);
  await io.writeFull("object", payload);
  assert.deepEqual(await io.read("object", 5n), payload);
  await io.setXattr("object", "kind", Buffer.from("test"));
  assert.equal((await io.getXattr("object", "kind")).toString(), "test");
  await io.setOmap("object", {alpha: Buffer.from("one")});
  assert.equal((await io.getOmap("object")).entries.alpha.toString(), "one");
  assert.deepEqual((await Array.fromAsync(io.objects())).map(value => value.name), ["object"]);

  const watch = io.watch("object", {autoAck: false});
  const received = once(watch, "notification");
  const notify = io.notify("object", Buffer.from("ping"));
  const [notification] = await received;
  assert.equal(notification.payload.toString(), "ping");
  await notification.ack(Buffer.from("pong"));
  assert.ok((await notify).includes(Buffer.from("pong")));
  await watch.close();
});

test("io context settings do not change under operations in flight", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  await io.writeFull("busy", Buffer.from("x"));
  const reads = Array.from({length: 16}, () => io.read("busy", 1n));
  const busy = (error: unknown) => error instanceof CephError && error.errno === 16;
  assert.throws(() => io.setNamespace("elsewhere"), busy);
  assert.throws(() => io.setLocatorKey("elsewhere"), busy);
  for (const data of await Promise.all(reads)) assert.equal(data.toString(), "x");
  io.setNamespace("elsewhere");
  io.setNamespace("");
  const watch = io.watch("busy");
  assert.throws(() => io.setNamespace("elsewhere"), busy);
  await watch.close();
  io.setNamespace("");
  await io.remove("busy");
});

test("lists objects a page at a time", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  const prefix = "stream-objects";
  const names = Array.from({length: 25}, (_, i) => `${prefix}-${i}`);
  for (const name of names) await io.writeFull(name, Buffer.from(name));
  const listed: string[] = [];
  for await (const object of io.objects({pageSize: 4})) if (object.name.startsWith(prefix)) listed.push(object.name);
  assert.deepEqual(listed.sort(), [...names].sort());
  // leaving a listing early closes it, or closing the io context below would fail with EBUSY
  for await (const object of io.objects({pageSize: 2})) { assert.ok(object.name); break; }
  // an open listing reads the namespace when it reads its first page, so the namespace may not change under it
  const busy = (error: unknown) => error instanceof CephError && error.errno === 16;
  const listing = io.objects({pageSize: 2});
  await listing.next();
  assert.throws(() => io.setNamespace("elsewhere"), busy);
  await listing.return(undefined);
  io.setNamespace("");
  for (const name of names) await io.remove(name);
});

test("large writes and reads, and reads past the end", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  const payload = Buffer.alloc(4 * 1024 * 1024 + 3, 7);
  await io.writeFull("zero-copy", payload);
  assert.deepEqual(await io.read("zero-copy", BigInt(payload.length)), payload);
  const tail = await io.read("zero-copy", 1024n * 1024n, BigInt(payload.length - 3));
  assert.deepEqual(tail, Buffer.from([7, 7, 7]));
  await io.remove("zero-copy");
});

test("compound write operations apply all steps or none", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  const failsWith = (errno: number) => (error: unknown) => error instanceof CephError && error.errno === errno;
  await io.writeOp("op").create({exclusive: true}).writeFull(Buffer.from("first")).setXattr("state", Buffer.from("ready")).operate();
  assert.equal((await io.read("op", 16n)).toString(), "first");
  assert.equal((await io.getXattr("op", "state")).toString(), "ready");

  await assert.rejects(io.writeOp("op").create({exclusive: true}).writeFull(Buffer.from("second")).operate(), failsWith(17));
  await assert.rejects(io.writeOp("op").compareXattr("state", "eq", Buffer.from("other")).writeFull(Buffer.from("second")).removeXattr("state").operate(), failsWith(125));
  assert.equal((await io.read("op", 16n)).toString(), "first");
  assert.equal((await io.getXattr("op", "state")).toString(), "ready");

  await io.writeOp("op").compareXattr("state", "eq", Buffer.from("ready")).writeFull(Buffer.from("second")).setXattr("state", Buffer.from("done")).operate();
  assert.equal((await io.read("op", 16n)).toString(), "second");
  assert.equal((await io.getXattr("op", "state")).toString(), "done");

  await assert.rejects(io.writeOp("op-missing").assertExists().writeFull(Buffer.from("x")).operate(), failsWith(2));
  await assert.rejects(io.stat("op-missing"), failsWith(2));
  await io.writeOp("op").remove().operate();
  await assert.rejects(io.stat("op"), failsWith(2));
});

test("compound write checks compare the stored value and the version", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  const failsWith = (errno: number) => (error: unknown) => error instanceof CephError && error.errno === errno;
  await io.writeFull("checked", Buffer.from("x"));
  await io.setXattr("checked", "v", Buffer.from("m"));
  for (const [comparison, value, passes] of [
    ["eq", "m", true], ["ne", "m", false], ["gt", "a", true], ["gt", "z", false], ["gte", "m", true],
    ["lt", "z", true], ["lt", "a", false], ["lte", "m", true],
  ] as const) {
    const op = io.writeOp("checked").compareXattr("v", comparison, Buffer.from(value)).operate();
    if (passes) await op; else await assert.rejects(op, failsWith(125), `${comparison} ${value}`);
  }

  await io.writeFull("checked", Buffer.from("v1"));
  const version = io.lastVersion;
  await assert.rejects(io.writeOp("checked").assertVersion(version + 1n).writeFull(Buffer.from("v2")).operate(), failsWith(75));
  await io.writeOp("checked").assertVersion(version).writeFull(Buffer.from("v2")).operate();
  await assert.rejects(io.writeOp("checked").assertVersion(version).writeFull(Buffer.from("v3")).operate(), failsWith(34));
  assert.equal((await io.read("checked", 16n)).toString(), "v2");

  const ops = Array.from({length: 8}, () => io.writeOp("checked").append(Buffer.from("!")).operate());
  assert.throws(() => io.setNamespace("elsewhere"), failsWith(16));
  await Promise.all(ops);
  await io.remove("checked");
});

test("a read of 0 bytes returns an empty Buffer, or ENOENT for a missing object", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  await io.writeFull("zero-length", Buffer.from("data"));
  const empty = await io.read("zero-length", 0n);
  assert.ok(Buffer.isBuffer(empty));
  assert.equal(empty.length, 0);
  assert.equal((await io.read("zero-length", 0n, 2n)).length, 0);
  await assert.rejects(io.read("zero-length-missing", 0n), (error: unknown) => error instanceof CephError && error.errno === 2);
  await io.remove("zero-length");
});

test("RBD image, I/O, metadata, snapshots, resize, and trash", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  const rbd = io.rbd();
  await rbd.create("image", 8n * 1024n * 1024n, {features: RbdFeature.Layering});
  await using image = await rbd.open("image");
  await image.write(0n, Buffer.from("ceph"));
  assert.equal((await image.read(0n, 4n)).toString(), "ceph");
  await image.setMetadata("owner", "node-librados");
  assert.equal(await image.metadata("owner"), "node-librados");
  await image.createSnapshot("first");
  assert.equal((await image.snapshots())[0]?.name, "first");
  await image.removeSnapshot("first", {confirm: "first"});
  await image.close();
  await rbd.moveToTrash("image");
});

test("synchronous calls on closed handles throw instead of aborting the process", {skip: !enabled}, async () => {
  const closedError = (error: unknown) => error instanceof Error && error.message === "resource is closed";
  const io = cluster.ioContext(pool);
  await io.close();
  assert.throws(() => io.setNamespace("x"), closedError);
  assert.throws(() => io.setLocatorKey("x"), closedError);
  assert.throws(() => io.setReadSnapshot(1n), closedError);
  assert.throws(() => io.poolId, closedError);
  assert.throws(() => io.lastVersion, closedError);

  const closed = await Cluster.connect({
    clusterName: process.env.CEPH_CLUSTER ?? "ceph",
    userName: process.env.CEPH_CLIENT ?? "client.admin",
    configFile: process.env.CEPH_CONF ?? null,
  });
  await closed.close();
  assert.throws(() => closed.config("mon_host"), closedError);
  assert.throws(() => closed.instanceId, closedError);
  assert.throws(() => closed.ioContext(pool), closedError);
});

test("lists the images in the trash, which can be restored and removed by id", {skip: !enabled}, async () => {
  await using io = cluster.ioContext(pool);
  io.setNamespace("trash-listing");
  const rbd = io.rbd();
  await using parent = cluster.ioContext(pool);
  await parent.rbd().createNamespace("trash-listing");
  assert.deepEqual(await rbd.trash(), []);
  const names = ["trash-a", "trash-b"];
  const before = Math.floor(Date.now() / 1000) * 1000;
  for (const name of names) {
    await rbd.create(name, 8n * 1024n * 1024n, {features: RbdFeature.Layering});
    await rbd.moveToTrash(name, 3600n);
  }
  const trash = await rbd.trash();
  assert.deepEqual(trash.map(image => image.name).sort(), names);
  assert.deepEqual(await rbd.list(), []);
  for (const image of trash) {
    assert.equal(image.source, RbdTrashSource.User);
    assert.ok(image.deletedAt.getTime() >= before && image.deletedAt.getTime() <= Date.now());
    assert.equal(image.deferredUntil.getTime() - image.deletedAt.getTime(), 3600_000);
  }

  const [a, b] = names.map(name => trash.find(image => image.name === name)!);
  await rbd.restoreFromTrash(a!.id, "trash-restored");
  assert.deepEqual((await rbd.list()).map(image => image.name), ["trash-restored"]);
  await assert.rejects(rbd.removeFromTrash(b!.id, {confirm: b!.id}), (error: unknown) => error instanceof CephError && error.errno === 1);
  await rbd.removeFromTrash(b!.id, {confirm: b!.id, force: true});
  assert.deepEqual(await rbd.trash(), []);
  await rbd.remove("trash-restored", {confirm: "trash-restored"});
  await parent.rbd().removeNamespace("trash-listing", {confirm: "trash-listing"});
});

test("lists groups, also when their names do not fit the first buffer", {skip: !enabled}, async () => {
  await using parent = cluster.ioContext(pool);
  await parent.rbd().createNamespace("group-listing");
  {
    await using io = cluster.ioContext(pool);
    const rbd = io.setNamespace("group-listing").rbd();
    assert.deepEqual(await rbd.groups(), []);
    const names = Array.from({length: 20}, (_, i) => `${"g".repeat(80)}-${String(i).padStart(2, "0")}`);
    await rbd.createGroup(names[0]!);
    assert.deepEqual(await rbd.groups(), [names[0]]);
    for (const name of names.slice(1)) await rbd.createGroup(name);
    assert.deepEqual((await rbd.groups()).sort(), names);
    for (const name of names) await rbd.removeGroup(name, {confirm: name});
    assert.deepEqual(await rbd.groups(), []);
  }
  await parent.rbd().removeNamespace("group-listing", {confirm: "group-listing"});
});

/** CRC-32C as librbd takes it: starting from -1 and not inverted at the end */
function crc32c(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0x82f63b78 : crc >>> 1;
  }
  return crc >>> 0;
}

test("clones a snapshot by id, and tells what it was once it is in the trash", {skip: !enabled || !capabilities.rbdCloneById}, async () => {
  await using io = cluster.ioContext(pool);
  const rbd = io.rbd();
  await rbd.create("clone-parent", 8n * 1024n * 1024n, {features: RbdFeature.Layering});
  {
    await using parent = await rbd.open("clone-parent");
    await parent.write(0n, Buffer.from("parent"));
    await parent.createSnapshot("base");
    const id = (await parent.snapshots())[0]!.id;
    await rbd.cloneById("clone-parent", id, "clone-child", {features: RbdFeature.Layering, order: 23, cloneFormat: 2});
    await using child = await rbd.open("clone-child");
    assert.equal((await child.read(0n, 6n)).toString(), "parent");
    assert.equal((await child.stat()).order, 23);
    await assert.rejects(rbd.cloneById("clone-parent", id + 1000n, "clone-missing", {cloneFormat: 2}), (error: unknown) => error instanceof CephError && error.errno === 2);

    // a snapshot that still has clones moves to the trash
    await parent.removeSnapshot("base", {confirm: "base"});
    assert.deepEqual(await parent.snapshotTrashInfo(id), {originalType: RbdSnapshotNamespaceType.User, originalName: "base"});
    await child.flatten();
  }
  await rbd.remove("clone-child", {confirm: "clone-child"});
  await rbd.remove("clone-parent", {confirm: "clone-parent"});
});

test("group snapshots list the snapshot of every image, which can be cloned", {skip: !enabled || !capabilities.rbdGroupSnapshotInfo}, async () => {
  await using io = cluster.ioContext(pool);
  const rbd = io.rbd();
  const names = ["group-a", "group-b"];
  await rbd.createGroup("group");
  assert.match(await rbd.groupId("group"), /^[0-9a-f]+$/);
  assert.deepEqual(await rbd.groupSnapshots("group"), []);
  for (const name of names) {
    await rbd.create(name, 8n * 1024n * 1024n, {features: RbdFeature.Layering | RbdFeature.ExclusiveLock});
    await using image = await rbd.open(name);
    await image.write(0n, Buffer.from(name));
    await rbd.addImageToGroup("group", name);
  }
  await rbd.createGroupSnapshot("group", "one");
  await rbd.createGroupSnapshot("group", "two");
  const snapshots = await rbd.groupSnapshots("group");
  assert.deepEqual(snapshots.map(snapshot => snapshot.name).sort(), ["one", "two"]);

  const one = await rbd.groupSnapshot("group", "one");
  assert.deepEqual(one, snapshots.find(snapshot => snapshot.name === "one"));
  assert.equal(one.complete, true);
  assert.ok(one.id && one.imageSnapshotName);
  assert.deepEqual(one.images.map(image => image.name).sort(), names);
  for (const image of one.images) assert.equal(image.poolId, io.poolId);
  await assert.rejects(rbd.groupSnapshot("group", "missing"), (error: unknown) => error instanceof CephError && error.errno === 2);

  const source = one.images.find(image => image.name === "group-a")!;
  await rbd.cloneById("group-a", source.snapshotId, "group-clone", {cloneFormat: 2});
  {
    await using clone = await rbd.open("group-clone");
    assert.equal((await clone.read(0n, 7n)).toString(), "group-a");
  }
  await rbd.remove("group-clone", {confirm: "group-clone"});
  for (const name of ["one", "two"]) await rbd.removeGroupSnapshot("group", name, {confirm: `group@${name}`});
  await rbd.removeGroup("group", {confirm: "group"});
  for (const name of names) await rbd.remove(name, {confirm: name});
});

test("the remote mirror namespace can be set while mirroring is not enabled", {skip: !enabled || !capabilities.rbdMirrorRemoteNamespace}, async () => {
  await using io = cluster.ioContext(pool);
  const rbd = io.rbd();
  await rbd.setMirrorMode(RbdMirrorMode.InitOnly);
  assert.equal(await rbd.mirrorMode(), BigInt(RbdMirrorMode.InitOnly));
  await rbd.createNamespace("mirrored");
  {
    await using namespaced = cluster.ioContext(pool);
    const local = namespaced.setNamespace("mirrored").rbd();
    await local.setMirrorRemoteNamespace("remote");
    assert.equal(await local.mirrorRemoteNamespace(), "remote");
    await local.setMirrorMode(RbdMirrorMode.Image);
    await assert.rejects(local.setMirrorRemoteNamespace("other"), (error: unknown) => error instanceof CephError && error.errno === 22);
    await local.setMirrorMode(RbdMirrorMode.Disabled);
  }
  await rbd.removeNamespace("mirrored", {confirm: "mirrored"});
  await rbd.setMirrorMode(RbdMirrorMode.Disabled);
});

test("writes data with a precomputed CRC-32C", {skip: !enabled || !capabilities.rbdWriteCrc32c}, async () => {
  assert.equal(crc32c(Buffer.from("123456789")), (0xe3069283 ^ 0xffffffff) >>> 0);
  await using io = cluster.ioContext(pool);
  const rbd = io.rbd();
  await rbd.create("crc", 8n * 1024n * 1024n, {features: RbdFeature.Layering});
  {
    await using image = await rbd.open("crc");
    const data = Buffer.alloc(8192, "crc32c");
    await image.writeWithCrc32c(4096n, data, crc32c(data));
    assert.deepEqual(await image.read(4096n, 8192n), data);
    await assert.rejects(image.writeWithCrc32c(0n, data, 2 ** 32), RangeError);
    await assert.rejects(image.writeWithCrc32c(8n * 1024n * 1024n, data, crc32c(data)), CephError);
  }
  await rbd.remove("crc", {confirm: "crc"});
});
