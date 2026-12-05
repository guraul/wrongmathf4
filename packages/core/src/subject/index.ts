import { mathProfile } from "./math.js";

import type { SubjectId, SubjectProfile } from "./types.js";

export * from "./types.js";
export { mathProfile };

/**
 * 学科注册表。
 *
 * 英文配置由后续 PR 接入；在它到位之前显式抛错，避免「静默按数学处理」——
 * 那种兜底会让英语题被数学规则误判，比报错更糟。
 */
const PROFILES: Partial<Record<SubjectId, SubjectProfile>> = {
  math: mathProfile,
};

export function isSubjectId(value: string): value is SubjectId {
  return value in PROFILES;
}

export function getSubjectProfile(id: SubjectId | undefined): SubjectProfile {
  const profile = PROFILES[id ?? "math"];
  if (profile === undefined) {
    throw new Error(`学科「${id}」还没有接入`);
  }
  return profile;
}
