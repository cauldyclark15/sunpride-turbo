/** The sample SAP connection is not Sunpride's price authority (SP-0267).
 * A configured real connection still owns prices; office lists remain editable
 * before that connection is available. SAP-origin rows are protected separately.
 * @param {Record<string,string|undefined>|undefined} env */
export function sapOwnsPrices(env) {
  return env?.SAP_MODE != null && !["mock", "off"].includes(env.SAP_MODE);
}
