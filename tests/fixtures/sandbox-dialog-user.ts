import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

export function dialogUser() {
  const dialogs: string[] = [];
  const user = {
    hasUI: true,
    approves: false,
    answers: undefined as Promise<unknown> | undefined,
    dialogFails: false,
    timeout: undefined as number | undefined,
  };
  const confirm: ExtensionContext['ui']['confirm'] = async (title, message, opts) => {
    user.timeout = opts?.timeout;
    dialogs.push(`${title}\n${message}`);
    if (user.dialogFails) throw new Error('The dialog failed.');
    await user.answers;
    return user.approves;
  };
  return { dialogs, user, confirm };
}
