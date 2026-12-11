import { describe, expect, it } from "vitest";

import { bankIdsKey } from "../lib/bank-ids";

describe("BankPassedSection 的 idsKey", () => {
  it("内容相同但数组引用变了，key 保持不变（父组件轮询不重复拉题库）", () => {
    const first = ["bank-1", "bank-2"];
    const second = ["bank-1", "bank-2"];

    expect(first).not.toBe(second);
    expect(bankIdsKey(first)).toBe(bankIdsKey(second));
  });

  it("内容增加/减少时 key 改变，需要重新拉取", () => {
    expect(bankIdsKey(["bank-1"])).not.toBe(bankIdsKey(["bank-1", "bank-2"]));
    expect(bankIdsKey(["bank-1", "bank-2"])).not.toBe(bankIdsKey(["bank-1"]));
  });

  it("顺序变化也视为内容变化，避免把勾选状态错位", () => {
    expect(bankIdsKey(["bank-1", "bank-2"])).not.toBe(bankIdsKey(["bank-2", "bank-1"]));
  });

  it("空列表得到稳定空 key", () => {
    expect(bankIdsKey([])).toBe("");
    expect(bankIdsKey([])).toBe(bankIdsKey([]));
  });
});
