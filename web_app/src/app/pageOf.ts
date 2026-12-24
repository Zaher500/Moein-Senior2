const ASSISTANT = '/assistant';

/**
 * The page a path belongs to. Every conversation of the assistant is the same page: moving between
 * them plays no page motion and does not send focus back to the h1.
 */
export const pageOf = (pathname: string) => (pathname.startsWith(`${ASSISTANT}/`) ? ASSISTANT : pathname);

/** The assistant opens a conversation at its latest message, so the shell must not scroll it to the top. */
export const scrollsItself = (page: string) => page === ASSISTANT;
