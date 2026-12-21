#pragma once

#include "common.h"

namespace nl {

// librbd functions that are newer than some Ceph client the addon has to load on. Linking against them would
// make the whole addon fail to load there, so they are looked up at run time and are null when missing. The
// types are declared here because the headers of an older release do not have them either; they match the
// layout in librbd.h
struct GroupImageSnapInfo {
  char* image_name;
  int64_t pool_id;
  uint64_t snap_id;
};

struct GroupSnapInfo2 {
  char* id;
  char* name;
  char* image_snap_name;
  rbd_group_snap_state_t state;
  int namespace_type;
  size_t image_snaps_count;
  GroupImageSnapInfo* image_snaps;
};

struct SnapTrashNamespace {
  rbd_snap_namespace_type_t original_namespace_type;
  char* original_name;
};

struct OptionalRbd {
  // Squid 19.2.0
  int (*rbd_clone4)(rados_ioctx_t, const char*, uint64_t, rados_ioctx_t, const char*, rbd_image_options_t);
  int (*rbd_snap_get_trash_namespace2)(rbd_image_t, uint64_t, SnapTrashNamespace*, size_t);
  int (*rbd_snap_trash_namespace_cleanup)(SnapTrashNamespace*, size_t);
  // Tentacle 20.2.0
  int (*rbd_group_get_id)(rados_ioctx_t, const char*, char*, size_t*);
  int (*rbd_group_snap_list2)(rados_ioctx_t, const char*, GroupSnapInfo2*, size_t*);
  void (*rbd_group_snap_list2_cleanup)(GroupSnapInfo2*, size_t);
  int (*rbd_group_snap_get_info)(rados_ioctx_t, const char*, const char*, GroupSnapInfo2*);
  void (*rbd_group_snap_get_info_cleanup)(GroupSnapInfo2*);
  int (*rbd_mirror_remote_namespace_get)(rados_ioctx_t, char*, size_t*);
  int (*rbd_mirror_remote_namespace_set)(rados_ioctx_t, const char*);
  // Tentacle 20.2.2
  int (*rbd_aio_write_with_crc32c)(rbd_image_t, uint64_t, size_t, const char*, uint32_t, rbd_completion_t, int);
};

const OptionalRbd& optional_rbd();

}  // namespace nl
