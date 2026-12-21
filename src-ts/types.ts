export interface CephVersion {
  major: number;
  minor: number;
  extra: number;
  string: string;
}

export interface Versions {
  rados: CephVersion;
  rbd: CephVersion;
  napi: number;
}

export interface Capabilities {
  radosWatch: boolean;
  radosMonitorLog: boolean;
  radosService: boolean;
  radosBlocklist: boolean;
  rbdNamespace: boolean;
  rbdTrash: boolean;
  rbdMigration: boolean;
  rbdEncryption: boolean;
  rbdGroups: boolean;
  rbdMirroring: boolean;
  rbdUpdateWatch: boolean;
  rbdQuiesceWatch: boolean;
  /** RbdPool.cloneById(). @since Ceph 19.2.0 (Squid) */
  rbdCloneById: boolean;
  /** RbdImage.snapshotTrashInfo(). @since Ceph 19.2.0 (Squid) */
  rbdSnapshotTrashInfo: boolean;
  /** RbdPool.groupId(). @since Ceph 20.2.0 (Tentacle) */
  rbdGroupId: boolean;
  /** RbdPool.groupSnapshots() and groupSnapshot(). @since Ceph 20.2.0 (Tentacle) */
  rbdGroupSnapshotInfo: boolean;
  /** RbdPool.mirrorRemoteNamespace() and setMirrorRemoteNamespace(). @since Ceph 20.2.0 (Tentacle) */
  rbdMirrorRemoteNamespace: boolean;
  /** RbdImage.writeWithCrc32c(). @since Ceph 20.2.2 (Tentacle) */
  rbdWriteCrc32c: boolean;
}

export interface ClusterOptions {
  clusterName?: string;
  userName?: string;
  /** `false` skips config-file loading; null/undefined searches Ceph's standard paths. */
  configFile?: string | null | false;
  parseEnvironment?: boolean;
  config?: Readonly<Record<string, string>>;
}

export interface ClusterStats {
  kb: bigint;
  kbUsed: bigint;
  kbAvailable: bigint;
  objects: bigint;
}

export interface ObjectStat {
  size: bigint;
  modifiedAt: Date;
}

export interface ObjectEntry {
  name: string;
  locator: string;
  namespace: string;
}

export type XattrComparison = "eq" | "ne" | "gt" | "gte" | "lt" | "lte";

export type WriteStep =
  | {type: "assertExists"}
  | {type: "assertVersion"; version: bigint}
  | {type: "compareXattr"; name: string; comparison: XattrComparison; value: Buffer}
  | {type: "create"; exclusive: boolean}
  | {type: "write"; data: Buffer; offset: bigint}
  | {type: "writeFull"; data: Buffer}
  | {type: "append"; data: Buffer}
  | {type: "truncate"; size: bigint}
  | {type: "zero"; offset: bigint; length: bigint}
  | {type: "remove"}
  | {type: "setXattr"; name: string; value: Buffer}
  | {type: "removeXattr"; name: string}
  | {type: "setOmap"; values: Record<string, Buffer>}
  | {type: "removeOmapKeys"; keys: string[]};

export interface OmapPage {
  entries: Record<string, Buffer>;
  more: boolean;
}

export type CommandTarget =
  | {kind: "mon"; name?: string}
  | {kind: "mgr"; name?: string}
  | {kind: "osd"; id: number}
  | {kind: "pg"; id: string};

export interface CommandResult {
  output: Buffer;
  status: string;
}

export interface ImageSpec { id: string; name: string }
export interface ImageStat { size: bigint; objectSize: bigint; objects: bigint; order: number }
export interface SnapshotInfo { id: bigint; size: bigint; name: string }
export interface TrashedImage {
  /** What restoreFromTrash() and removeFromTrash() need */
  id: string;
  /** Name of the image before it was moved to the trash */
  name: string;
  source: RbdTrashSource;
  deletedAt: Date;
  /** Until then the image can only be removed with `force` */
  deferredUntil: Date;
}
export interface SnapshotTrashInfo { originalType: RbdSnapshotNamespaceType; originalName: string }
export interface GroupSnapshotInfo {
  id: string;
  name: string;
  /** Name of the snapshot that the group snapshot made of every image */
  imageSnapshotName: string;
  /** `false` while the snapshot is being created, or when that failed halfway */
  complete: boolean;
  namespaceType: RbdGroupSnapshotNamespaceType;
  images: {name: string; poolId: bigint; snapshotId: bigint}[];
}
export interface RbdPoolStats {
  images: bigint;
  imageProvisionedBytes: bigint;
  imageMaxProvisionedBytes: bigint;
  imageSnapshots: bigint;
  trashImages: bigint;
  trashProvisionedBytes: bigint;
  trashMaxProvisionedBytes: bigint;
  trashSnapshots: bigint;
}

export interface Confirmation { confirm: string }
export interface ForceConfirmation extends Confirmation { force?: boolean }

export interface MonitorLogEntry {
  line: string; channel: string; who: string; name: string; level: string; message: string;
  seconds: bigint; nanoseconds: bigint; sequence: bigint; dropped: bigint;
}

export interface ObjectNotification {
  notifyId: bigint; cookie: bigint; notifierId: bigint; payload: Buffer; dropped: bigint;
  ack(payload?: Buffer): Promise<void>;
}

export enum RbdLockMode {
  Exclusive = 0,
  Shared = 1,
  /** Exclusive, but clients that ask for the lock wait until it is released instead of failing. @since Ceph 20.2.1 (Tentacle), and 19.2.4 (Squid) */
  ExclusiveTransient = 2,
}
export enum RbdMirrorMode {
  Disabled = 0,
  Image = 1,
  Pool = 2,
  /** Initialized but not enabled, in the default namespace only. @since Ceph 20.2.0 (Tentacle) */
  InitOnly = 3,
}
/** What moved an image to the trash */
export enum RbdTrashSource {
  User = 0,
  Mirroring = 1,
  /** @since Ceph 14.2.0 (Nautilus) */
  Migration = 2,
  /** @since Ceph 14.2.0 (Nautilus) */
  Removing = 3,
  /** @since Ceph 15.2.0 (Octopus) */
  UserParent = 4,
}
export enum RbdSnapshotNamespaceType { User = 0, Group = 1, Trash = 2, Mirror = 3 }
export enum RbdGroupSnapshotNamespaceType { User = 0 }
export enum RbdMirrorImageMode { Journal = 0, Snapshot = 1 }
export enum RbdEncryptionFormat { Luks1 = 0, Luks2 = 1 }
export enum RbdEncryptionAlgorithm { Aes128 = 0, Aes256 = 1 }

export const RbdFeature = {
  Layering: 1n,
  StripingV2: 2n,
  ExclusiveLock: 4n,
  ObjectMap: 8n,
  FastDiff: 16n,
  DeepFlatten: 32n,
  Journaling: 64n,
  DataPool: 128n,
  Operations: 256n,
  Migrating: 512n,
  NonPrimary: 1024n,
} as const;

export const RadosOperationFlag = {
  Exclusive: 0x1,
  FailOk: 0x2,
  Random: 0x4,
  Sequential: 0x8,
  WillNeed: 0x10,
  DontNeed: 0x20,
  NoCache: 0x40,
  Fua: 0x80,
} as const;

export const RadosLockFlag = { Renew: 1, MustRenew: 2 } as const;
export const RadosSnapshot = { Head: -2n, Directory: -1n } as const;
