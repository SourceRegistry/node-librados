import assert from "node:assert/strict";
import {test} from "node:test";
import {capabilities, CephConfirmationError, CephError, CephNotSupportedError, Cluster, RbdFeature, RbdImage, RbdPool, versions} from "../../src-ts";

test("reports native ABI versions and capabilities", () => {
  assert.equal(versions.napi, 9);
  assert.equal(typeof versions.rados.major, "number");
  assert.equal(typeof versions.rbd.string, "string");
  assert.equal(typeof capabilities.radosWatch, "boolean");
});

test("newer librbd functions are found when the installed client has them, and refused when it does not", async () => {
  // librbd 1.19 is Squid, 1.20 Tentacle, 1.21 Umbrella
  const {minor} = versions.rbd;
  assert.equal(capabilities.rbdCloneById, minor >= 19);
  assert.equal(capabilities.rbdSnapshotTrashInfo, minor >= 19);
  assert.equal(capabilities.rbdGroupId, minor >= 20);
  assert.equal(capabilities.rbdGroupSnapshotInfo, minor >= 20);
  assert.equal(capabilities.rbdMirrorRemoteNamespace, minor >= 20);

  const called = async () => "called";
  const pool = new RbdPool({cloneById: called, groupId: called, groupSnapshots: called, groupSnapshot: called, mirrorRemoteNamespaceGet: called, mirrorRemoteNamespaceSet: called} as never);
  const image = new RbdImage({snapTrashInfo: called, writeWithCrc32c: called} as never, "image");
  for (const [capability, call] of [
    ["rbdCloneById", () => pool.cloneById("a", 1n, "b")],
    ["rbdSnapshotTrashInfo", () => image.snapshotTrashInfo(1n)],
    ["rbdGroupId", () => pool.groupId("g")],
    ["rbdGroupSnapshotInfo", () => pool.groupSnapshots("g")],
    ["rbdGroupSnapshotInfo", () => pool.groupSnapshot("g", "s")],
    ["rbdMirrorRemoteNamespace", () => pool.mirrorRemoteNamespace()],
    ["rbdMirrorRemoteNamespace", () => pool.setMirrorRemoteNamespace("n")],
    ["rbdWriteCrc32c", () => image.writeWithCrc32c(0n, Buffer.from("x"), 0)],
  ] as const) {
    if (capabilities[capability]) await call(); else await assert.rejects(call(), CephNotSupportedError);
  }
});

test("exports bigint feature masks", () => {
  assert.equal(RbdFeature.Layering, 1n);
  assert.equal(RbdFeature.Journaling, 64n);
});

test("destructive operations require matching confirmation", () => {
  const pool = new RbdPool({remove: async () => undefined} as never);
  assert.throws(() => pool.remove("danger", {confirm: "other"}), CephConfirmationError);
});

test("recognizes structured errors emitted by the native addon", () => {
  const error = Object.assign(new Error("rados_read: not found"), {
    name: "CephError", code: -2, errno: 2, operation: "rados_read", resource: "object",
  });
  assert.ok(error instanceof CephError);
  assert.equal(CephError.normalize(error).resource, "object");
});

test("normalize() turns error-like objects into a CephError and keeps real ones", () => {
  const plain = Object.assign(new Error("busy"), {code: -16, operation: "rados_ioctx_set_namespace"});
  const normalized = CephError.normalize(plain);
  assert.equal(Object.getPrototypeOf(normalized), CephError.prototype);
  assert.equal(normalized.errno, 16);
  assert.equal(normalized.code, -16);
  assert.equal(normalized.message, "busy");
  assert.equal(normalized.operation, "rados_ioctx_set_namespace");
  assert.equal(normalized.cause, plain);

  const real = new CephError("busy", {code: -16, errno: 16, operation: "op"});
  assert.equal(CephError.normalize(real), real);
  assert.throws(() => CephError.normalize(new Error("other")), /other/);
});

test("native errors name their errno", async () => {
  await assert.rejects(Cluster.connect({configFile: "/nonexistent/node-librados/ceph.conf", parseEnvironment: false}), (error: unknown) => {
    assert.ok(error instanceof CephError);
    assert.equal(error.code, -2);
    assert.equal((error as CephError).codeName, "ENOENT");
    assert.equal(CephError.normalize(error).codeName, "ENOENT");
    return true;
  });
});
