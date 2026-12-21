import {CephConfirmationError, CephNotSupportedError} from "./errors";
import {EventEmitter} from "node:events";
import {native, type NativeCluster, type NativeImageUpdateWatch, type NativeIoContext, type NativeMonitorLog, type NativeObjectWatch, type NativeRbdImage, type NativeRbdPool} from "./native";
import type {Capabilities, ClusterOptions, CommandResult, CommandTarget, Confirmation, ForceConfirmation, GroupSnapshotInfo, ImageSpec, ImageStat, MonitorLogEntry, ObjectEntry, ObjectNotification, ObjectStat, OmapPage, RbdPoolStats, SnapshotInfo, SnapshotTrashInfo, TrashedImage, WriteStep, XattrComparison} from "./types";

export * from "./errors";
export * from "./types";

export const versions = native.versions();
export const capabilities = native.capabilities();

const finalizer = new FinalizationRegistry<{close(): Promise<void>}>(resource => { void resource.close().catch(() => undefined); });

function encodeDictionary(value: Readonly<Record<string, string>>): Buffer {
  const fields: string[] = [];
  for (const [key, item] of Object.entries(value)) fields.push(key, item);
  return Buffer.from(`${fields.join("\0")}\0\0`);
}

function requireConfirmation(operation: string, expected: string, supplied: Confirmation): void {
  if (supplied?.confirm !== expected) throw new CephConfirmationError(operation, expected);
}

function requireCapability(capability: keyof Capabilities, operation: string): void {
  if (!capabilities[capability]) throw new CephNotSupportedError(operation);
}

export class Cluster {
  readonly #native: NativeCluster;
  readonly #finalizerToken = {};

  private constructor(handle: NativeCluster) {
    this.#native = handle;
    finalizer.register(this, handle, this.#finalizerToken);
  }

  /** @since Ceph 0.67 (Dumpling): `rados_create2`, `rados_conf_read_file`, `rados_conf_parse_env`, `rados_conf_set`, `rados_connect` */
  static async connect(options: ClusterOptions = {}): Promise<Cluster> {
    const handle = new native.NativeCluster(options.clusterName ?? "ceph", options.userName ?? "client.admin");
    try {
      if (options.configFile !== false) handle.configReadFile(options.configFile ?? null);
      if (options.parseEnvironment !== false) handle.configParseEnv(null);
      for (const [key, value] of Object.entries(options.config ?? {})) handle.configSet(key, value);
      await handle.connect();
      return new Cluster(handle);
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  get closed(): boolean { return this.#native.closed; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_get_instance_id` */
  get instanceId(): bigint { return this.#native.instanceId; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_conf_get` */
  config(key: string): string { return this.#native.configGet(key); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_cluster_fsid` */
  fsid(): Promise<string> { return this.#native.fsid(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_cluster_stat` */
  stats() { return this.#native.stats(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_pool_list` */
  pools() { return this.#native.pools(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_pool_lookup` */
  poolId(name: string) { return this.#native.poolLookup(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_pool_reverse_lookup` */
  poolName(id: bigint) { return this.#native.poolReverseLookup(id); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_pool_create` */
  createPool(name: string) { return this.#native.poolCreate(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_pool_delete` */
  deletePool(name: string, confirmation: Confirmation): Promise<void> { requireConfirmation("deletePool", name, confirmation); return this.#native.poolDelete(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_ioctx_create` */
  ioContext(pool: string): IoContext { return new IoContext(this.#native.openIoContext(pool)); }
  /** @since Ceph 0.72 (Emperor): `rados_ping_monitor` */
  pingMonitor(name: string) { return this.#native.pingMonitor(name); }
  /** @since Ceph 0.80 (Firefly): `rados_wait_for_latest_osdmap` */
  waitForLatestOsdMap() { return this.#native.waitForLatestOsdMap(); }
  /** @since Ceph 16.2.0 (Pacific): `rados_blocklist_add` */
  blocklist(address: string, expireSeconds = 0) { return this.#native.blocklistAdd(address, expireSeconds); }
  /** @since Ceph 12.2.0 (Luminous): `rados_service_register` */
  registerService(service: string, daemon: string, metadata: Readonly<Record<string, string>>) { return this.#native.serviceRegister(service, daemon, encodeDictionary(metadata)); }
  /** @since Ceph 12.2.0 (Luminous): `rados_service_update_status` */
  updateServiceStatus(status: Readonly<Record<string, string>>) { return this.#native.serviceUpdateStatus(encodeDictionary(status)); }
  /** @since Ceph 12.2.0 (Luminous): `rados_monitor_log2` */
  monitorLogs(options: {level?: "debug" | "info" | "warn" | "warning" | "err" | "error"; queueSize?: number} = {}): MonitorLogSubscription {
    let subscription!: MonitorLogSubscription;
    const pending: MonitorLogEntry[] = [];
    const handle = this.#native.monitorLog(options.level ?? "info", options.queueSize ?? 1024, entry => subscription ? subscription.dispatch(entry) : pending.push(entry));
    subscription = new MonitorLogSubscription(handle);
    for (const entry of pending) subscription.dispatch(entry);
    return subscription;
  }
  /**
   * @since Ceph 0.67 (Dumpling) for monitors, OSDs and placement groups, Ceph 11.2.0 (Kraken) for the active
   * manager, Ceph 15.2.0 (Octopus) for a manager by name
   */
  unsafeCommand(target: CommandTarget, command: object | string, input = Buffer.alloc(0)): Promise<CommandResult> {
    const targetValue = target.kind === "osd" ? String(target.id) : target.kind === "pg" ? target.id : target.name ?? "";
    return this.#native.command(target.kind, targetValue, [typeof command === "string" ? command : JSON.stringify(command)], input);
  }
  async close(): Promise<void> { finalizer.unregister(this.#finalizerToken); await this.#native.close(); }
  async [Symbol.asyncDispose](): Promise<void> { await this.close(); }
}

export class IoContext {
  readonly #native: NativeIoContext;
  readonly #finalizerToken = {};
  constructor(handle: NativeIoContext) { this.#native = handle; finalizer.register(this, handle, this.#finalizerToken); }
  get closed() { return this.#native.closed; }
  get poolName() { return this.#native.poolName; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_ioctx_get_id` */
  get poolId() { return this.#native.poolId; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_get_last_version` */
  get lastVersion() { return this.#native.lastVersion; }
  /** @since Ceph 0.67 (Dumpling): `rados_ioctx_set_namespace` */
  setNamespace(value = "") { this.#native.setNamespace(value); return this; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_ioctx_locator_set_key` */
  setLocatorKey(value: string | null) { this.#native.setLocatorKey(value); return this; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_ioctx_snap_set_read` */
  setReadSnapshot(value: bigint) { this.#native.setReadSnapshot(value); return this; }
  /** @since Ceph 10.2.1 (Jewel): `rados_ioctx_pool_required_alignment2` */
  requiredAlignment() { return this.#native.requiredAlignment(); }
  /** @since Ceph 10.2.1 (Jewel): `rados_ioctx_pool_requires_alignment2` */
  requiresAlignment() { return this.#native.requiresAlignment(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_write` */
  write(oid: string, data: Buffer, offset = 0n) { return this.#native.write(oid, data, offset); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_write_full` */
  writeFull(oid: string, data: Buffer) { return this.#native.writeFull(oid, data); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_append` */
  append(oid: string, data: Buffer) { return this.#native.append(oid, data); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_read` */
  read(oid: string, length: bigint, offset = 0n): Promise<Buffer> { return this.#native.read(oid, length, offset); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_remove` */
  remove(oid: string) { return this.#native.remove(oid); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_trunc` */
  truncate(oid: string, size: bigint) { return this.#native.truncate(oid, size); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_stat` */
  stat(oid: string): Promise<ObjectStat> { return this.#native.stat(oid); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_setxattr` */
  setXattr(oid: string, name: string, value: Buffer) { return this.#native.setXattr(oid, name, value); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_getxattr` */
  getXattr(oid: string, name: string) { return this.#native.getXattr(oid, name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_rmxattr` */
  removeXattr(oid: string, name: string) { return this.#native.removeXattr(oid, name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_getxattrs` */
  getXattrs(oid: string) { return this.#native.getXattrs(oid); }
  /** @since Ceph 13.2.0 (Mimic): `rados_read_op_omap_get_vals2`, `rados_omap_get_next2` */
  getOmap(oid: string, options: {startAfter?: string; prefix?: string; maxReturn?: bigint} = {}): Promise<OmapPage> { return this.#native.getOmap(oid, options.startAfter ?? "", options.prefix ?? "", options.maxReturn ?? 1024n); }
  /** @since Ceph 13.2.0 (Mimic): `rados_write_op_omap_set2` */
  setOmap(oid: string, values: Record<string, Buffer>) { return this.#native.setOmap(oid, values); }
  /** @since Ceph 13.2.0 (Mimic): `rados_write_op_omap_rm_keys2` */
  removeOmapKeys(oid: string, keys: string[]) { return this.#native.removeOmapKeys(oid, keys); }
  /** @since Ceph 0.80 (Firefly): `rados_create_write_op`, `rados_write_op_operate` */
  writeOp(oid: string): WriteOperation { return new WriteOperation(steps => this.#native.writeOp(oid, steps)); }
  /**
   * Lists the objects a page at a time, so a pool of any size can be listed without holding it in memory
   * @since Ceph 16.2.0 (Pacific): `rados_nobjects_list_open`, `rados_nobjects_list_next2`
   */
  async *objects(options: {pageSize?: number} = {}): AsyncGenerator<ObjectEntry> {
    const list = this.#native.openObjectList();
    try {
      for (;;) {
        const page = await list.next(options.pageSize ?? 1024);
        yield* page.entries;
        if (page.done) return;
      }
    } finally {
      await list.close();
    }
  }
  /** @since Ceph 0.94 (Hammer): `rados_notify2` */
  notify(oid: string, payload = Buffer.alloc(0), timeoutMs = 30_000n) { return this.#native.notify(oid, payload, timeoutMs); }
  /** @since Ceph 11.2.0 (Kraken): `rados_watch3` */
  watch(oid: string, options: {timeoutSeconds?: number; queueSize?: number; autoAck?: boolean} = {}): ObjectWatch {
    let subscription!: ObjectWatch;
    const pending: Array<["notification" | "error", any]> = [];
    const handle = this.#native.watch(oid, options.timeoutSeconds ?? 30, options.queueSize ?? 1024, (kind, value) => subscription ? subscription.dispatch(kind, value) : pending.push([kind, value]));
    subscription = new ObjectWatch(handle, options.autoAck ?? true);
    for (const [kind, value] of pending) subscription.dispatch(kind, value);
    return subscription;
  }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rados_aio_flush` */
  flush() { return this.#native.flush(); }
  /** @since Ceph 0.67 (Dumpling): `rados_lock_exclusive` */
  lockExclusive(oid: string, name: string, cookie: string, options: {description?: string; durationMs?: bigint; flags?: number} = {}) { return this.#native.lockExclusive(oid, name, cookie, options.description ?? "", options.durationMs ?? 0n, options.flags ?? 0); }
  /** @since Ceph 0.67 (Dumpling): `rados_lock_shared` */
  lockShared(oid: string, name: string, cookie: string, tag: string, options: {description?: string; durationMs?: bigint; flags?: number} = {}) { return this.#native.lockShared(oid, name, cookie, tag, options.description ?? "", options.durationMs ?? 0n, options.flags ?? 0); }
  /** @since Ceph 0.67 (Dumpling): `rados_unlock` */
  unlock(oid: string, name: string, cookie: string) { return this.#native.unlock(oid, name, cookie); }
  /** @since Ceph 0.67 (Dumpling): `rados_break_lock` */
  breakLock(oid: string, name: string, client: string, cookie: string) { return this.#native.breakLock(oid, name, client, cookie); }
  rbd(): RbdPool { return new RbdPool(this.#native.rbd()); }
  async close(): Promise<void> { finalizer.unregister(this.#finalizerToken); await this.#native.close(); }
  async [Symbol.asyncDispose](): Promise<void> { await this.close(); }
}

/**
 * Steps applied to one object atomically by a single OSD operation: every step takes effect, or none does.
 * A failed check fails the whole operation before anything is written: assertExists() with ENOENT,
 * assertVersion() with ERANGE when the object is newer and EOVERFLOW when it is older, compareXattr() with
 * ECANCELED, and create({exclusive: true}) with EEXIST
 */
export class WriteOperation {
  readonly #steps: WriteStep[] = [];
  constructor(private readonly run: (steps: WriteStep[]) => Promise<void>) {}
  /** @since Ceph 0.80 (Firefly): `rados_write_op_assert_exists` */
  assertExists() { this.#steps.push({type: "assertExists"}); return this; }
  /** @since Ceph 0.94 (Hammer): `rados_write_op_assert_version` */
  assertVersion(version: bigint) { this.#steps.push({type: "assertVersion", version}); return this; }
  /**
   * Passes when the stored xattr compares to value as given, e.g. "gt" when it is greater. Values compare as strings
   * @since Ceph 0.80 (Firefly): `rados_write_op_cmpxattr`
   */
  compareXattr(name: string, comparison: XattrComparison, value: Buffer) { this.#steps.push({type: "compareXattr", name, comparison, value}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_create` */
  create(options: {exclusive?: boolean} = {}) { this.#steps.push({type: "create", exclusive: options.exclusive ?? true}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_write` */
  write(data: Buffer, offset = 0n) { this.#steps.push({type: "write", data, offset}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_write_full` */
  writeFull(data: Buffer) { this.#steps.push({type: "writeFull", data}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_append` */
  append(data: Buffer) { this.#steps.push({type: "append", data}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_truncate` */
  truncate(size: bigint) { this.#steps.push({type: "truncate", size}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_zero` */
  zero(offset: bigint, length: bigint) { this.#steps.push({type: "zero", offset, length}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_remove` */
  remove() { this.#steps.push({type: "remove"}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_setxattr` */
  setXattr(name: string, value: Buffer) { this.#steps.push({type: "setXattr", name, value}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_rmxattr` */
  removeXattr(name: string) { this.#steps.push({type: "removeXattr", name}); return this; }
  /** @since Ceph 13.2.0 (Mimic): `rados_write_op_omap_set2` */
  setOmap(values: Record<string, Buffer>) { this.#steps.push({type: "setOmap", values}); return this; }
  /** @since Ceph 13.2.0 (Mimic): `rados_write_op_omap_rm_keys2` */
  removeOmapKeys(keys: string[]) { this.#steps.push({type: "removeOmapKeys", keys}); return this; }
  /** @since Ceph 0.80 (Firefly): `rados_write_op_operate` */
  operate(): Promise<void> { return this.run([...this.#steps]); }
}

export class RbdPool {
  constructor(readonly nativeHandle: NativeRbdPool) {}
  /** @since Ceph 14.2.0 (Nautilus): `rbd_list2` */
  list(): Promise<ImageSpec[]> { return this.nativeHandle.list(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_create2` */
  create(name: string, size: bigint, options: {features?: bigint; order?: number} = {}) { return this.nativeHandle.create(name, size, options.features ?? 0n, options.order ?? 0); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_remove` */
  remove(name: string, confirmation: Confirmation) { requireConfirmation("RbdPool.remove", name, confirmation); return this.nativeHandle.remove(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_rename` */
  rename(from: string, to: string) { return this.nativeHandle.rename(from, to); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_open`, `rbd_open_read_only` */
  async open(name: string, options: {snapshot?: string; readOnly?: boolean} = {}): Promise<RbdImage> { return new RbdImage(await this.nativeHandle.open(name, options.snapshot ?? null, options.readOnly ?? false), name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_clone` */
  clone(parent: string, snapshot: string, child: string, options: {features?: bigint; order?: number} = {}) { return this.nativeHandle.clone(parent, snapshot, child, options.features ?? 0n, options.order ?? 0); }
  /**
   * Clones a snapshot by id, which also works for snapshots that are not made by a user, such as those in
   * GroupSnapshotInfo.images. These need clone format 2. Options that are not given use the cluster's defaults
   * @since Ceph 19.2.0 (Squid): `rbd_clone4`
   */
  async cloneById(parent: string, snapshotId: bigint, child: string, options: {features?: bigint; order?: number; cloneFormat?: 1 | 2} = {}): Promise<void> { requireCapability("rbdCloneById", "RbdPool.cloneById()"); await this.nativeHandle.cloneById(parent, snapshotId, child, options.features ?? 0n, options.order ?? 0, options.cloneFormat ?? 0); }
  /** @since Ceph 12.2.0 (Luminous): `rbd_trash_move` */
  moveToTrash(name: string, delaySeconds = 0n) { return this.nativeHandle.trashMove(name, delaySeconds); }
  /**
   * Lists the images in the trash, with the ids that restoreFromTrash() and removeFromTrash() need
   * @since Ceph 12.2.0 (Luminous): `rbd_trash_list`
   */
  trash(): Promise<TrashedImage[]> { return this.nativeHandle.trashList(); }
  /** @since Ceph 12.2.0 (Luminous): `rbd_trash_restore` */
  restoreFromTrash(id: string, name: string) { return this.nativeHandle.trashRestore(id, name); }
  /** @since Ceph 12.2.0 (Luminous): `rbd_trash_remove` */
  removeFromTrash(id: string, options: ForceConfirmation) { requireConfirmation("RbdPool.removeFromTrash", id, options); return this.nativeHandle.trashRemove(id, options.force ?? false); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_namespace_list` */
  namespaces() { return this.nativeHandle.namespaceList(); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_namespace_create` */
  createNamespace(name: string) { return this.nativeHandle.namespaceCreate(name); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_namespace_remove` */
  removeNamespace(name: string, confirmation: Confirmation) { requireConfirmation("RbdPool.removeNamespace", name, confirmation); return this.nativeHandle.namespaceRemove(name); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_pool_stats_get` */
  stats(): Promise<RbdPoolStats> { return this.nativeHandle.stats(); }
  /** @since Ceph 10.2.1 (Jewel): `rbd_mirror_mode_get` */
  mirrorMode(): Promise<bigint> { return this.nativeHandle.advanced("mirrorModeGet", [], []); }
  /** @since Ceph 10.2.1 (Jewel): `rbd_mirror_mode_set` */
  async setMirrorMode(mode: number): Promise<void> { await this.nativeHandle.advanced("mirrorModeSet", [], [BigInt(mode)]); }
  /**
   * The namespace on the remote cluster that this namespace is mirrored with
   * @since Ceph 20.2.0 (Tentacle): `rbd_mirror_remote_namespace_get`
   */
  async mirrorRemoteNamespace(): Promise<string> { requireCapability("rbdMirrorRemoteNamespace", "RbdPool.mirrorRemoteNamespace()"); return this.nativeHandle.mirrorRemoteNamespaceGet(); }
  /**
   * Can only be set while mirroring is disabled, and is reset when mirroring is disabled
   * @since Ceph 20.2.0 (Tentacle): `rbd_mirror_remote_namespace_set`
   */
  async setMirrorRemoteNamespace(namespace: string): Promise<void> { requireCapability("rbdMirrorRemoteNamespace", "RbdPool.setMirrorRemoteNamespace()"); await this.nativeHandle.mirrorRemoteNamespaceSet(namespace); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_migration_prepare` */
  async prepareMigration(source: string, destination: string): Promise<void> { await this.nativeHandle.advanced("migrationPrepare", [source, destination], []); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_migration_execute` */
  async executeMigration(name: string): Promise<void> { await this.nativeHandle.advanced("migrationExecute", [name], []); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_migration_commit` */
  async commitMigration(name: string, confirmation: Confirmation): Promise<void> { requireConfirmation("RbdPool.commitMigration", name, confirmation); await this.nativeHandle.advanced("migrationCommit", [name], []); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_migration_abort` */
  async abortMigration(name: string, confirmation: Confirmation): Promise<void> { requireConfirmation("RbdPool.abortMigration", name, confirmation); await this.nativeHandle.advanced("migrationAbort", [name], []); }
  /**
   * Lists the names of the groups
   * @since Ceph 13.2.0 (Mimic): `rbd_group_list`
   */
  groups(): Promise<string[]> { return this.nativeHandle.groupList(); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_create` */
  async createGroup(name: string): Promise<void> { await this.nativeHandle.advanced("groupCreate", [name], []); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_remove` */
  async removeGroup(name: string, confirmation: Confirmation): Promise<void> { requireConfirmation("RbdPool.removeGroup", name, confirmation); await this.nativeHandle.advanced("groupRemove", [name], []); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_rename` */
  async renameGroup(from: string, to: string): Promise<void> { await this.nativeHandle.advanced("groupRename", [from, to], []); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_image_add` */
  async addImageToGroup(group: string, image: string): Promise<void> { await this.nativeHandle.advanced("groupImageAdd", [group, image], []); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_image_remove` */
  async removeImageFromGroup(group: string, image: string): Promise<void> { await this.nativeHandle.advanced("groupImageRemove", [group, image], []); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_snap_create` */
  async createGroupSnapshot(group: string, snapshot: string): Promise<void> { await this.nativeHandle.advanced("groupSnapshotCreate", [group, snapshot], []); }
  /** @since Ceph 13.2.0 (Mimic): `rbd_group_snap_remove` */
  async removeGroupSnapshot(group: string, snapshot: string, confirmation: Confirmation): Promise<void> { requireConfirmation("RbdPool.removeGroupSnapshot", `${group}@${snapshot}`, confirmation); await this.nativeHandle.advanced("groupSnapshotRemove", [group, snapshot], []); }
  /** @since Ceph 20.2.0 (Tentacle): `rbd_group_get_id` */
  async groupId(group: string): Promise<string> { requireCapability("rbdGroupId", "RbdPool.groupId()"); return this.nativeHandle.groupId(group); }
  /**
   * Lists the snapshots of a group with the snapshot of each image
   * @since Ceph 20.2.0 (Tentacle): `rbd_group_snap_list2`
   */
  async groupSnapshots(group: string): Promise<GroupSnapshotInfo[]> { requireCapability("rbdGroupSnapshotInfo", "RbdPool.groupSnapshots()"); return this.nativeHandle.groupSnapshots(group); }
  /** @since Ceph 20.2.0 (Tentacle): `rbd_group_snap_get_info` */
  async groupSnapshot(group: string, snapshot: string): Promise<GroupSnapshotInfo> { requireCapability("rbdGroupSnapshotInfo", "RbdPool.groupSnapshot()"); return this.nativeHandle.groupSnapshot(group, snapshot); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_group_snap_rollback` */
  async rollbackGroupSnapshot(group: string, snapshot: string, confirmation: Confirmation): Promise<void> { requireConfirmation("RbdPool.rollbackGroupSnapshot", `${group}@${snapshot}`, confirmation); await this.nativeHandle.advanced("groupSnapshotRollback", [group, snapshot], []); }
}

export class RbdImage {
  readonly #finalizerToken = {};
  constructor(readonly nativeHandle: NativeRbdImage, readonly name: string) { finalizer.register(this, nativeHandle, this.#finalizerToken); }
  get closed() { return this.nativeHandle.closed; }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_stat` */
  stat(): Promise<ImageStat> { return this.nativeHandle.stat(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_get_size` */
  size() { return this.nativeHandle.size(); }
  /** @since Ceph 11.2.0 (Kraken): `rbd_resize2` */
  resize(size: bigint, options: {allowShrink?: boolean} = {}) { return this.nativeHandle.resize(size, options.allowShrink ?? false); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_get_features` */
  features() { return this.nativeHandle.features(); }
  /** @since Ceph 0.94 (Hammer): `rbd_get_flags` */
  flags() { return this.nativeHandle.flags(); }
  /** @since Ceph 0.94 (Hammer): `rbd_read2` */
  read(offset: bigint, length: bigint, flags = 0) { return this.nativeHandle.read(offset, length, flags); }
  /** @since Ceph 0.94 (Hammer): `rbd_write2` */
  write(offset: bigint, data: Buffer, flags = 0) { return this.nativeHandle.write(offset, data, flags); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_discard` */
  discard(offset: bigint, length: bigint) { return this.nativeHandle.discard(offset, length); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_flush` */
  flush() { return this.nativeHandle.flush(); }
  /** @since Ceph 0.87 (Giant): `rbd_invalidate_cache` */
  invalidateCache() { return this.nativeHandle.invalidateCache(); }
  /**
   * Writes data whose CRC-32C is already known, so librbd does not compute it again. The checksum starts from -1
   * (0xFFFFFFFF) and is not inverted at the end. librbd does not verify it: with a wrong checksum the write never
   * completes, so the promise stays pending, the image cannot be closed and the process may not exit
   * @since Ceph 20.2.2 (Tentacle): `rbd_aio_write_with_crc32c`
   */
  async writeWithCrc32c(offset: bigint, data: Buffer, crc32c: number, flags = 0): Promise<void> { requireCapability("rbdWriteCrc32c", "RbdImage.writeWithCrc32c()"); await this.nativeHandle.writeWithCrc32c(offset, data, crc32c, flags); }
  /**
   * What a snapshot in the trash namespace was before it was removed while clones still used it
   * @since Ceph 19.2.0 (Squid): `rbd_snap_get_trash_namespace2`
   */
  async snapshotTrashInfo(snapshotId: bigint): Promise<SnapshotTrashInfo> { requireCapability("rbdSnapshotTrashInfo", "RbdImage.snapshotTrashInfo()"); return this.nativeHandle.snapTrashInfo(snapshotId); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_list` */
  snapshots() { return this.nativeHandle.snapList(); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_create` */
  createSnapshot(name: string) { return this.nativeHandle.snapCreate(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_remove` */
  removeSnapshot(name: string, confirmation: Confirmation) { requireConfirmation("RbdImage.removeSnapshot", name, confirmation); return this.nativeHandle.snapRemove(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_set` */
  selectSnapshot(name: string | null) { return this.nativeHandle.snapSet(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_protect` */
  protectSnapshot(name: string) { return this.nativeHandle.snapProtect(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_unprotect` */
  unprotectSnapshot(name: string) { return this.nativeHandle.snapUnprotect(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_snap_rollback` */
  rollbackSnapshot(name: string, confirmation: Confirmation) { requireConfirmation("RbdImage.rollbackSnapshot", name, confirmation); return this.nativeHandle.snapRollback(name); }
  /** @since Ceph 0.56 (Bobtail) or earlier: `rbd_flatten` */
  flatten() { return this.nativeHandle.flatten(); }
  /** @since Ceph 9.2.0 (Infernalis): `rbd_metadata_get` */
  metadata(key: string) { return this.nativeHandle.metadataGet(key); }
  /** @since Ceph 9.2.0 (Infernalis): `rbd_metadata_set` */
  setMetadata(key: string, value: string) { return this.nativeHandle.metadataSet(key, value); }
  /** @since Ceph 9.2.0 (Infernalis): `rbd_metadata_remove` */
  removeMetadata(key: string) { return this.nativeHandle.metadataRemove(key); }
  /** @since Ceph 9.2.0 (Infernalis): `rbd_metadata_list` */
  listMetadata(startAfter = "", maxReturn = 1024n) { return this.nativeHandle.metadataList(startAfter, maxReturn); }
  /** @since Ceph 10.2.6 (Jewel): `rbd_lock_acquire` */
  acquireLock(mode = 0) { return this.nativeHandle.lockAcquire(mode); }
  /** @since Ceph 10.2.6 (Jewel): `rbd_lock_release` */
  releaseLock() { return this.nativeHandle.lockRelease(); }
  /** @since Ceph 10.2.6 (Jewel): `rbd_lock_break` */
  breakLock(mode: number, owner: string) { return this.nativeHandle.lockBreak(mode, owner); }
  /** @since Ceph 0.94 (Hammer): `rbd_is_exclusive_lock_owner` */
  isLockOwner() { return this.nativeHandle.lockOwner(); }
  /** @since Ceph 10.2.3 (Jewel): `rbd_update_watch` */
  watchUpdates(options: {queueSize?: number} = {}): ImageUpdateWatch {
    let subscription!: ImageUpdateWatch;
    const pending: bigint[] = [];
    const handle = this.nativeHandle.watchUpdates(options.queueSize ?? 1024, count => subscription ? subscription.dispatch(count) : pending.push(count));
    subscription = new ImageUpdateWatch(handle);
    for (const count of pending) subscription.dispatch(count);
    return subscription;
  }
  /** @since Ceph 15.2.0 (Octopus): `rbd_mirror_image_enable2` */
  async enableMirroring(mode: number): Promise<void> { await this.nativeHandle.advanced("mirrorEnable", [], [BigInt(mode)]); }
  /** @since Ceph 10.2.1 (Jewel): `rbd_mirror_image_disable` */
  async disableMirroring(force = false): Promise<void> { await this.nativeHandle.advanced("mirrorDisable", [], [force ? 1n : 0n]); }
  /** @since Ceph 10.2.1 (Jewel): `rbd_mirror_image_promote` */
  async promoteMirror(force = false): Promise<void> { await this.nativeHandle.advanced("mirrorPromote", [], [force ? 1n : 0n]); }
  /** @since Ceph 10.2.1 (Jewel): `rbd_mirror_image_demote` */
  async demoteMirror(): Promise<void> { await this.nativeHandle.advanced("mirrorDemote", [], []); }
  /** @since Ceph 10.2.1 (Jewel): `rbd_mirror_image_resync` */
  async resyncMirror(): Promise<void> { await this.nativeHandle.advanced("mirrorResync", [], []); }
  /** @since Ceph 15.2.0 (Octopus): `rbd_mirror_image_create_snapshot` */
  mirrorSnapshot(): Promise<bigint> { return this.nativeHandle.advanced("mirrorSnapshot", [], []); }
  /** @since Ceph 14.2.0 (Nautilus): `rbd_sparsify` */
  async sparsify(sparseSize: bigint): Promise<void> { await this.nativeHandle.advanced("sparsify", [], [sparseSize]); }
  /** @since Ceph 9.2.0 (Infernalis): `rbd_rebuild_object_map` */
  async rebuildObjectMap(): Promise<void> { await this.nativeHandle.advanced("rebuildObjectMap", [], []); }
  /** @since Ceph 9.2.0 (Infernalis): `rbd_update_features` */
  async updateFeatures(features: bigint, enabled: boolean): Promise<void> { await this.nativeHandle.advanced("updateFeatures", [], [features, enabled ? 1n : 0n]); }
  /** @since Ceph 16.2.0 (Pacific): `rbd_encryption_format` */
  async formatEncryption(format: number, algorithm: number, passphrase: string): Promise<void> { await this.nativeHandle.advanced("encryptionFormat", [passphrase], [BigInt(format), BigInt(algorithm)]); }
  /** @since Ceph 16.2.0 (Pacific): `rbd_encryption_load` */
  async loadEncryption(format: number, algorithm: number, passphrase: string): Promise<void> { await this.nativeHandle.advanced("encryptionLoad", [passphrase], [BigInt(format), BigInt(algorithm)]); }
  async close(): Promise<void> { finalizer.unregister(this.#finalizerToken); await this.nativeHandle.close(); }
  async [Symbol.asyncDispose](): Promise<void> { await this.close(); }
}

export class MonitorLogSubscription extends EventEmitter {
  #closed = false;
  constructor(private readonly handle: NativeMonitorLog) { super(); }
  dispatch(entry: MonitorLogEntry): void {
    if (this.#closed) return;
    if (entry.dropped > 0n) this.emit("overflow", entry.dropped);
    this.emit("log", entry);
  }
  async close(): Promise<void> { if (this.#closed) return; this.#closed = true; await this.handle.close(); this.emit("close"); }
  async [Symbol.asyncDispose](): Promise<void> { await this.close(); }
}

export class ObjectWatch extends EventEmitter {
  #closed = false;
  constructor(private readonly handle: NativeObjectWatch, readonly autoAck: boolean) { super(); }
  get cookie(): bigint { return this.handle.cookie; }
  dispatch(kind: "notification" | "error", value: any): void {
    if (this.#closed) return;
    if (kind === "error") {
      this.emit("error", new Error(`RADOS watch failed with code ${value.code}`));
      return;
    }
    let acknowledged = false;
    const notification: ObjectNotification = {
      ...value,
      ack: async (payload = Buffer.alloc(0)) => {
        if (acknowledged) throw new Error("Notification was already acknowledged");
        acknowledged = true;
        await this.handle.ack(value.notifyId, value.cookie, payload);
      },
    };
    if (notification.dropped > 0n) this.emit("overflow", notification.dropped);
    this.emit("notification", notification);
    if (this.autoAck && !acknowledged) void notification.ack().catch(error => this.emit("error", error));
  }
  async close(): Promise<void> { if (this.#closed) return; this.#closed = true; await this.handle.close(); this.emit("close"); }
  async [Symbol.asyncDispose](): Promise<void> { await this.close(); }
}

export class ImageUpdateWatch extends EventEmitter {
  #closed = false;
  constructor(private readonly handle: NativeImageUpdateWatch) { super(); }
  dispatch(coalesced: bigint): void { if (!this.#closed) this.emit("update", {coalesced}); }
  async close(): Promise<void> { if (this.#closed) return; this.#closed = true; await this.handle.close(); this.emit("close"); }
  async [Symbol.asyncDispose](): Promise<void> { await this.close(); }
}
