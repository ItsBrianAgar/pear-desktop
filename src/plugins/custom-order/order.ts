// A list's saved order. While `active` is off the list shows YouTube Music's
// own sort, but the ids are kept so "Custom" can be picked again later.
export type SavedOrder = { active: boolean; ids: string[] };

// Ids on the page in saved order; anything not saved (added since) goes last,
// in the order YouTube Music gave it
export const arrange = (natural: string[], saved: string[]) => {
  const rank = new Map(saved.map((id, i) => [id, i]));
  const rankOf = (id: string) => rank.get(id) ?? saved.length;
  return natural
    .map((id, index) => ({ id, index }))
    .sort((a, b) => rankOf(a.id) - rankOf(b.id) || a.index - b.index)
    .map(({ id }) => id);
};

// The saved order after a drag. `shown` is what's on the page, in its new
// order. Ids that aren't on the page (a section that shows fewer items, or a
// page that's still loading) stay right after whatever they used to follow.
export const merge = (shown: string[], saved: string[]) => {
  const present = new Set(shown);
  const result = [...new Set(shown)];
  let previous: string | null = null;
  for (const id of saved) {
    if (!present.has(id)) {
      result.splice(
        previous === null ? 0 : result.indexOf(previous) + 1,
        0,
        id,
      );
      present.add(id);
    }
    previous = id;
  }
  return result;
};
