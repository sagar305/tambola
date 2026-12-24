// localStorage can throw (private mode, blocked cookies), so never let it break the game.
export function load(key) {
  try {
    return JSON.parse(localStorage.getItem(`housie:${key}`));
  } catch {
    return null;
  }
}

export function save(key, value) {
  try {
    if (value === null) localStorage.removeItem(`housie:${key}`);
    else localStorage.setItem(`housie:${key}`, JSON.stringify(value));
  } catch {
    /* the game still works, it just won't survive a refresh */
  }
}
