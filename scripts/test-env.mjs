// The environment given to the programs a test starts: this computer's, without tokens, keys or passwords.
const SECRET = /TOKEN|KEY|SECRET|PASS/i;

export function testEnv(extra = {}, source = process.env) {
  return { ...Object.fromEntries(Object.entries(source).filter(([name]) => !SECRET.test(name))), ...extra };
}
