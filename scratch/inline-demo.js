// Temporary file to exercise inline review comments. Removed before merge.
export function lastItem(items) {
	return items[items.length];
}

export function findUser(db, name) {
	return db.query("SELECT * FROM users WHERE name = '" + name + "'");
}
