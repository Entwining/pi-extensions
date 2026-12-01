// The user at the sandbox's confirmation dialog: the answer, what the user
// waits for before giving it, whether the dialog fails, and whether the mode
// has dialogs; and the dialogs shown.
export function dialogUser() {
  const dialogs: string[] = [];
  const user = {
    hasUI: true,
    approves: false,
    answers: undefined as Promise<unknown> | undefined,
    dialogFails: false,
  };
  // As in Pi, a signal closes the dialog with a false answer until the user answers.
  const confirm = async (title: string, message: string, opts?: { signal?: AbortSignal }) => {
    dialogs.push(`${title}\n${message}`);
    if (user.dialogFails) throw new Error('The dialog failed.');
    const { signal } = opts ?? {};
    if (signal?.aborted) return false;
    if (user.answers) {
      const closed = new Promise<'closed'>((resolve) =>
        signal?.addEventListener('abort', () => resolve('closed'), { once: true }),
      );
      if ((await Promise.race([user.answers, closed])) === 'closed') return false;
    }
    return user.approves;
  };
  return { dialogs, user, confirm };
}
