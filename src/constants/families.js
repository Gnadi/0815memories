// How many families one account may found, as firestore.rules enforces it
// (foundingCounted): each family brings its own storage and print quota, and
// any account with a confirmed email can found one. Change both together.
export const MAX_FOUNDED_FAMILIES = 3
