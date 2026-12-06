/**
 * Тести: люди мережі — прямо в базу. З пристрою нова мережа приходить без людей, прав і доступу (server/sync.js, аудит
 * 2026-12-06: інакше будь-хто міг вписати в свою мережу чужий акаунт); справжній шлях — запрошення (server/members.js).
 */
export async function seedMembers(db, networkId, { memberIds = [], memberPermissions = {}, staffAccess = {} } = {}) {
  await db.query(
    "UPDATE records SET data = data || $2::jsonb, seq = nextval('change_seq') WHERE collection = 'networks' AND id = $1",
    [networkId, JSON.stringify({ memberIds, memberPermissions, staffAccess })]
  )
}
