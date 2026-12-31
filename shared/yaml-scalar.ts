/** YAML 标量（服务端建工程与前端预览共用；勿单边改）：
 * 安全 plain 不加引号；歧义/特殊字符（中文、空格、YAML 关键字等）用 JSON 双引号。 */
export function yamlScalar(value: string): string {
  const plainSafe = /^[A-Za-z][A-Za-z0-9_./-]*$/;
  const ambiguous = ["true", "false", "null", "yes", "no", "on", "off", "~"].includes(value.toLowerCase()) ||
    /^[-+]?[0-9._]+$/.test(value);
  return plainSafe.test(value) && !ambiguous ? value : JSON.stringify(value);
}
