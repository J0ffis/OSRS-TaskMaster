// What the address bar shows for the profile on screen.
//
// An uploaded profile is found by its id, so its link used to turn into #id=<hash> as soon as it
// loaded, even when the visitor had typed a player name (#Joffis). For a PUBLIC profile opened
// by name, the name is the better address: it reads well, anyone can use it, and reloading it
// finds the same public profile. Everything else keeps what it needs to be found again:
//   - a private uploaded profile stays #id=<id>: that view-only link is what lets a share link
//     work (a private profile can't be found by name, except in the owner's own browser);
//   - a profile opened from an id link (a share link, or the plugin's Open website) keeps that id;
//   - the address never carries the edit token.

export function addressFor({ source, name, sampleType, byName }) {
  if (source?.kind === "sample") return `#sample=${sampleType}`;
  if (source?.kind === "sync") {
    return source.public && byName ? `#${encodeURIComponent(name)}` : `#id=${source.id}`;
  }
  return `#${encodeURIComponent(name)}`;
}
