/**
 * BankPassedSection 的依赖 key：只看 ids 内容，不看数组引用。
 *
 * 父组件轮询时每次都会 setBatch 出一个新的 passedBankIds 数组，若直接拿数组
 * 当 effect 依赖，每次轮询都会重新拉整库。内容不变时 key 必须保持不变。
 */
export function bankIdsKey(ids: readonly string[]): string {
  return ids.join("\u0000");
}
