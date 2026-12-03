// Firestore Security Rules tests. Run with `npm test` (starts the Firestore emulator; needs Java).
import { readFileSync } from 'node:fs'
import { after, before, beforeEach, describe, test } from 'node:test'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore'

const ADMIN = 'admin'
let env

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
const testRules = rules.replace(/function adminUid\(\) \{ return '[^']*'; \}/, `function adminUid() { return '${ADMIN}'; }`)
if (testRules === rules) throw new Error('adminUid() line not found in firestore.rules')

const as = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore()
const team = (n = 'Gnomes') => ({ team: { id: 1, name: n }, players: [{ id: 1, name: 'Fizz' }], hash: 'h1', updatedAt: serverTimestamp() })
const match = () => ({ match: { id: 7, score: { us: 2, them: 1 } }, events: [{ id: 1, type: 'td' }], hash: 'h2', updatedAt: serverTimestamp() })
const coachDoc = (coach = 'Max') => ({ coach, device: 'd1', updatedAt: serverTimestamp() })

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-buben', firestore: { rules: testRules } })
})
after(async () => env?.cleanup())

beforeEach(async () => {
  await env.clearFirestore()
  // Seed with rules disabled: alice and bob are members with published data, admin is implicitly a member.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    for (const uid of ['alice', 'bob']) {
      await setDoc(doc(db, 'members', uid), { coach: uid, joinedAt: 1 })
      await setDoc(doc(db, 'coaches', uid), { coach: uid, device: 'd', updatedAt: 1 })
      await setDoc(doc(db, 'coaches', uid, 'teams', '1'), { team: { id: 1 }, players: [], hash: 'x', updatedAt: 1 })
      await setDoc(doc(db, 'coaches', uid, 'matches', '1'), { match: { id: 1 }, events: [], hash: 'x', updatedAt: 1 })
    }
    await setDoc(doc(db, 'requests', 'carol'), { coach: 'Carol', requestedAt: 1 })
    await setDoc(doc(db, 'participants', 'p1'), { coach: 'Lena', team: "Grimgut's Gobbos", rosterId: 'goblin', createdAt: 1 })
  })
})

describe('strangers get nothing', () => {
  for (const [who, uid] of [['signed out', null], ['signed-in non-member', 'mallory']]) {
    test(`${who} cannot read league data`, async () => {
      const db = as(uid)
      await assertFails(getDoc(doc(db, 'coaches', 'alice')))
      await assertFails(getDoc(doc(db, 'coaches', 'alice', 'teams', '1')))
      await assertFails(getDocs(collectionGroup(db, 'teams')))
      await assertFails(getDocs(collectionGroup(db, 'matches')))
      await assertFails(getDocs(collection(db, 'members')))
      await assertFails(getDoc(doc(db, 'members', 'alice')))
      await assertFails(getDocs(collection(db, 'requests')))
      await assertFails(getDoc(doc(db, 'requests', 'carol')))
    })
    test(`${who} cannot write league data`, async () => {
      const db = as(uid)
      await assertFails(setDoc(doc(db, 'coaches', 'alice', 'teams', '2'), team()))
      await assertFails(setDoc(doc(db, 'members', uid ?? 'x'), { coach: 'Me', joinedAt: 1 }))
      if (uid) await assertFails(setDoc(doc(db, 'coaches', uid), coachDoc()))
      if (uid) await assertFails(setDoc(doc(db, 'coaches', uid, 'teams', '1'), team()))
    })
  }
  test('signed out cannot create a join request', async () => {
    await assertFails(setDoc(doc(as(null), 'requests', 'x'), { coach: 'X', requestedAt: serverTimestamp() }))
  })
})

describe('join requests', () => {
  test('a signed-in user can create, read, update and withdraw their own request', async () => {
    const db = as('dave')
    const ref = doc(db, 'requests', 'dave')
    await assertSucceeds(getDoc(ref)) // not there yet: reading your own path is allowed
    await assertSucceeds(setDoc(ref, { coach: 'Dave', requestedAt: serverTimestamp() }))
    await assertSucceeds(getDoc(ref))
    await assertSucceeds(setDoc(ref, { coach: 'Dave the Brave', requestedAt: serverTimestamp() }))
    await assertSucceeds(deleteDoc(ref))
  })
  test('the user can read whether they are a member', async () => {
    await assertSucceeds(getDoc(doc(as('dave'), 'members', 'dave')))
  })
  test('cannot write someone else’s request', async () => {
    await assertFails(setDoc(doc(as('dave'), 'requests', 'carol'), { coach: 'Evil', requestedAt: serverTimestamp() }))
    await assertFails(deleteDoc(doc(as('dave'), 'requests', 'carol')))
  })
  test('request must be well-formed', async () => {
    const ref = doc(as('dave'), 'requests', 'dave')
    await assertFails(setDoc(ref, { coach: '', requestedAt: serverTimestamp() }))
    await assertFails(setDoc(ref, { coach: 'x'.repeat(41), requestedAt: serverTimestamp() }))
    await assertFails(setDoc(ref, { coach: 'Dave', requestedAt: 123 }))
    await assertFails(setDoc(ref, { coach: 'Dave', requestedAt: serverTimestamp(), admin: true }))
  })
  test('a request may name a participant-list entry', async () => {
    const ref = doc(as('dave'), 'requests', 'dave')
    await assertSucceeds(setDoc(ref, { coach: 'Lena', participant: 'p1', requestedAt: serverTimestamp() }))
    await assertFails(setDoc(ref, { coach: 'Lena', participant: 7, requestedAt: serverTimestamp() }))
    await assertFails(setDoc(ref, { coach: 'Lena', participant: 'x'.repeat(41), requestedAt: serverTimestamp() }))
  })
  test('members cannot list requests; admin can', async () => {
    await assertFails(getDocs(collection(as('alice'), 'requests')))
    await assertSucceeds(getDocs(collection(as(ADMIN), 'requests')))
  })
})

describe('admin', () => {
  test('admin approves a request (member created, request deleted in one batch)', async () => {
    const db = as(ADMIN)
    const b = writeBatch(db)
    b.set(doc(db, 'members', 'carol'), { coach: 'Carol', joinedAt: serverTimestamp() })
    b.delete(doc(db, 'requests', 'carol'))
    await assertSucceeds(b.commit())
    // carol can now publish and read
    await assertSucceeds(setDoc(doc(as('carol'), 'coaches', 'carol', 'teams', '3'), team()))
    await assertSucceeds(getDocs(collectionGroup(as('carol'), 'teams')))
  })
  test('admin can add themselves as a member and publish without a member doc', async () => {
    await assertSucceeds(setDoc(doc(as(ADMIN), 'coaches', ADMIN), coachDoc('Ron')))
    await assertSucceeds(setDoc(doc(as(ADMIN), 'members', ADMIN), { coach: 'Ron', joinedAt: serverTimestamp() }))
  })
  test('admin removes a member: access is cut off at once', async () => {
    await assertSucceeds(deleteDoc(doc(as(ADMIN), 'members', 'bob')))
    await assertFails(getDocs(collectionGroup(as('bob'), 'teams')))
    await assertFails(setDoc(doc(as('bob'), 'coaches', 'bob', 'teams', '1'), team()))
    await assertFails(deleteDoc(doc(as('bob'), 'coaches', 'bob', 'teams', '1')))
  })
  test('admin can delete a coach’s data but not write it', async () => {
    await assertFails(setDoc(doc(as(ADMIN), 'coaches', 'bob', 'teams', '1'), team('Hijacked')))
    await assertSucceeds(deleteDoc(doc(as(ADMIN), 'coaches', 'bob', 'teams', '1')))
    await assertSucceeds(deleteDoc(doc(as(ADMIN), 'coaches', 'bob')))
  })
  test('member doc must be well-formed', async () => {
    await assertFails(setDoc(doc(as(ADMIN), 'members', 'zed'), { coach: 'Zed', joinedAt: 1, admin: true }))
  })
})

describe('participant list', () => {
  test('signed-in users (also non-members) can read it; signed out cannot', async () => {
    await assertSucceeds(getDocs(collection(as('mallory'), 'participants')))
    await assertSucceeds(getDocs(collection(as('alice'), 'participants')))
    await assertFails(getDocs(collection(as(null), 'participants')))
  })
  test('only the admin writes it', async () => {
    for (const uid of ['alice', 'mallory']) {
      const db = as(uid)
      await assertFails(setDoc(doc(db, 'participants', 'p2'), { coach: 'X', team: 'Y', createdAt: 1 }))
      await assertFails(updateDoc(doc(db, 'participants', 'p1'), { uid }))
      await assertFails(deleteDoc(doc(db, 'participants', 'p1')))
    }
    const db = as(ADMIN)
    await assertSucceeds(setDoc(doc(db, 'participants', 'p2'), { coach: 'Olaf', team: 'Nordmänner', rosterId: '', createdAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(doc(db, 'participants', 'p1'), { uid: 'dave' }))
    await assertSucceeds(deleteDoc(doc(db, 'participants', 'p2')))
  })
  test('approving links the coach to their entry in the same batch', async () => {
    const db = as(ADMIN)
    const b = writeBatch(db)
    b.set(doc(db, 'members', 'carol'), { coach: 'Lena', joinedAt: serverTimestamp() })
    b.update(doc(db, 'participants', 'p1'), { uid: 'carol' })
    b.delete(doc(db, 'requests', 'carol'))
    await assertSucceeds(b.commit())
  })
  test('entries must be well-formed', async () => {
    const db = as(ADMIN)
    await assertFails(setDoc(doc(db, 'participants', 'p3'), { coach: '', team: 'Y' }))
    await assertFails(setDoc(doc(db, 'participants', 'p3'), { coach: 'X', team: 'y'.repeat(61) }))
    await assertFails(setDoc(doc(db, 'participants', 'p3'), { coach: 'X', team: 'Y', admin: true }))
    await assertFails(setDoc(doc(db, 'participants', 'p3'), { coach: 'X', team: 'Y', uid: 5 }))
    await assertFails(setDoc(doc(db, 'participants', 'p3'), { coach: 'X', team: 'Y', sheetName: 'x'.repeat(41) }))
    await assertFails(setDoc(doc(db, 'participants', 'p3'), { coach: 'X', team: 'Y', sheetName: 3 }))
  })
  test('a coach can have several entries (one per team), each with its name in the old sheet', async () => {
    const db = as(ADMIN)
    await assertSucceeds(setDoc(doc(db, 'participants', 'p3'), { coach: 'Lena', team: 'Grünhaut Gang', rosterId: 'orc', sheetName: 'Lena (O)', createdAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(doc(db, 'participants', 'p1'), { sheetName: 'Lena (G)' }))
  })
})

describe('admin fixes to a coach’s game', () => {
  const fix = (x = {}) => ({
    uid: 'alice', matchId: 1, opponent: { name: 'Gobbos', coach: 'Lena', rosterId: 'goblin', pid: 'p1', nr: 2 }, score: { us: 2, them: 1 }, createdAt: serverTimestamp(), ...x,
  })
  test('only the admin writes them, with the id <uid>_<matchId>', async () => {
    await assertFails(setDoc(doc(as('alice'), 'fixes', 'alice_1'), fix()))
    await assertFails(setDoc(doc(as('bob'), 'fixes', 'alice_1'), fix()))
    const db = as(ADMIN)
    await assertSucceeds(setDoc(doc(db, 'fixes', 'alice_1'), fix()))
    await assertSucceeds(setDoc(doc(db, 'fixes', 'bob_1'), fix({ uid: 'bob', opponent: { name: 'X', coach: '', rosterId: '', ref: { uid: 'alice', teamId: 1 }, nr: 1 } })))
    await assertFails(setDoc(doc(db, 'fixes', 'alice_2'), fix()))
  })
  test('fixes must be well-formed', async () => {
    const db = as(ADMIN)
    await assertFails(setDoc(doc(db, 'fixes', 'alice_1'), fix({ matchId: '1' })))
    await assertFails(setDoc(doc(db, 'fixes', 'alice_1'), fix({ extra: true })))
    await assertFails(setDoc(doc(db, 'fixes', 'alice_1'), fix({ opponent: { name: 'X', admin: true } })))
    await assertFails(setDoc(doc(db, 'fixes', 'alice_1'), fix({ opponent: { name: 'X', nr: 0 } })))
    await assertFails(setDoc(doc(db, 'fixes', 'alice_1'), fix({ score: { us: 1, them: 'x' } })))
    await assertFails(setDoc(doc(db, 'fixes', 'alice_1'), fix({ score: { us: 1, them: 0, extra: 1 } })))
  })
  test('members read them, strangers not; the owner (or the admin) deletes them', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'fixes', 'alice_1'), { uid: 'alice', matchId: 1, score: { us: 1, them: 0 }, createdAt: 1 })
    })
    await assertSucceeds(getDocs(query(collection(as('alice'), 'fixes'), where('uid', '==', 'alice'))))
    await assertSucceeds(getDocs(collection(as('bob'), 'fixes')))
    await assertFails(getDocs(collection(as('mallory'), 'fixes')))
    await assertFails(getDocs(collection(as(null), 'fixes')))
    await assertFails(deleteDoc(doc(as('bob'), 'fixes', 'alice_1')))
    await assertFails(updateDoc(doc(as('alice'), 'fixes', 'alice_1'), { score: { us: 9, them: 0 } }))
    await assertSucceeds(deleteDoc(doc(as('alice'), 'fixes', 'alice_1')))
  })
})

describe('league results (admin-recorded)', () => {
  const res = (x = {}) => ({ a: 'p1', b: 'p2', sa: 2, sb: 1, date: 1763000000000, month: '2026-11', source: 'sheet', createdAt: serverTimestamp(), ...x })
  test('members read them; strangers and signed-out users do not', async () => {
    await assertSucceeds(getDocs(collection(as('alice'), 'results')))
    await assertFails(getDocs(collection(as('mallory'), 'results')))
    await assertFails(getDocs(collection(as(null), 'results')))
  })
  test('only the admin writes them', async () => {
    await assertFails(setDoc(doc(as('alice'), 'results', 'r1'), res()))
    const db = as(ADMIN)
    await assertSucceeds(setDoc(doc(db, 'results', 'r1'), res()))
    await assertSucceeds(setDoc(doc(db, 'results', 'r2'), { a: 'p1', b: 'p2', sa: 0, sb: 0, ca: 1, cb: 0, date: 1763000000000, source: 'admin', createdAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(as('alice'), 'results', 'r1'), { sa: 9 }))
    await assertFails(deleteDoc(doc(as('alice'), 'results', 'r1')))
    await assertSucceeds(deleteDoc(doc(db, 'results', 'r1')))
  })
  test('results must be well-formed', async () => {
    const db = as(ADMIN)
    await assertFails(setDoc(doc(db, 'results', 'r3'), res({ b: 'p1' })))
    await assertFails(setDoc(doc(db, 'results', 'r3'), res({ sa: -1 })))
    await assertFails(setDoc(doc(db, 'results', 'r3'), res({ sa: 1.5 })))
    await assertFails(setDoc(doc(db, 'results', 'r3'), res({ month: 'Nov' })))
    await assertFails(setDoc(doc(db, 'results', 'r3'), res({ source: 'coach' })))
    await assertFails(setDoc(doc(db, 'results', 'r3'), res({ extra: true })))
  })
})

describe('members', () => {
  test('can read everything in the league', async () => {
    const db = as('alice')
    await assertSucceeds(getDocs(collectionGroup(db, 'teams')))
    await assertSucceeds(getDocs(collectionGroup(db, 'matches')))
    await assertSucceeds(getDocs(collection(db, 'members')))
    await assertSucceeds(getDocs(collection(db, 'coaches')))
    await assertSucceeds(getDoc(doc(db, 'coaches', 'bob', 'teams', '1')))
  })
  test('write, update and delete their own data', async () => {
    const db = as('alice')
    await assertSucceeds(setDoc(doc(db, 'coaches', 'alice'), coachDoc('Alice')))
    await assertSucceeds(setDoc(doc(db, 'coaches', 'alice', 'teams', '2'), team()))
    await assertSucceeds(updateDoc(doc(db, 'coaches', 'alice', 'teams', '2'), { hash: 'h9' }))
    await assertSucceeds(setDoc(doc(db, 'coaches', 'alice', 'matches', '12'), match()))
    await assertSucceeds(deleteDoc(doc(db, 'coaches', 'alice', 'matches', '12')))
  })
  test('cannot touch another coach’s data', async () => {
    const db = as('alice')
    await assertFails(setDoc(doc(db, 'coaches', 'bob'), coachDoc('Bob?')))
    await assertFails(setDoc(doc(db, 'coaches', 'bob', 'teams', '1'), team('Hijacked')))
    await assertFails(updateDoc(doc(db, 'coaches', 'bob', 'matches', '1'), { hash: 'y' }))
    await assertFails(deleteDoc(doc(db, 'coaches', 'bob', 'teams', '1')))
    await assertFails(deleteDoc(doc(db, 'coaches', 'bob')))
  })
  test('cannot add members, approve requests or make themselves admin', async () => {
    const db = as('alice')
    await assertFails(setDoc(doc(db, 'members', 'mallory'), { coach: 'M', joinedAt: 1 }))
    await assertFails(deleteDoc(doc(db, 'members', 'bob')))
    await assertFails(deleteDoc(doc(db, 'requests', 'carol')))
    await assertFails(getDoc(doc(db, 'requests', 'carol')))
    await assertFails(setDoc(doc(db, 'league', 'config'), { adminUid: 'alice' }))
  })
  test('only teams/matches with numeric ids and known fields', async () => {
    const db = as('alice')
    await assertFails(setDoc(doc(db, 'coaches', 'alice', 'junk', '1'), team()))
    await assertFails(setDoc(doc(db, 'coaches', 'alice', 'teams', 'abc'), team()))
    await assertFails(setDoc(doc(db, 'coaches', 'alice', 'teams', '1'), { ...team(), extra: 1 }))
    await assertFails(setDoc(doc(db, 'coaches', 'alice'), { coach: 'Alice', admin: true }))
    await assertFails(setDoc(doc(db, 'coaches', 'alice'), { coach: '' }))
  })
  test('a full publish batch (200 docs + coach doc) passes the rules', async () => {
    const db = as('alice')
    const b = writeBatch(db)
    for (let i = 1; i <= 200; i++) b.set(doc(db, 'coaches', 'alice', i % 2 ? 'teams' : 'matches', String(i)), i % 2 ? team() : match())
    b.set(doc(db, 'coaches', 'alice'), coachDoc('Alice'))
    await assertSucceeds(b.commit())
  })
  test('nothing else in the database is reachable', async () => {
    await assertFails(getDoc(doc(as('alice'), 'secrets', 'x')))
    await assertFails(setDoc(doc(as('alice'), 'secrets', 'x'), { a: 1 }))
  })
})

describe('deployed rules', () => {
  test('only the configured admin uid is admin', async () => {
    const env2 = await initializeTestEnvironment({ projectId: 'demo-buben-2', firestore: { rules } })
    try {
      await assertFails(getDocs(collection(env2.authenticatedContext('anyone').firestore(), 'requests')))
      await assertFails(setDoc(doc(env2.authenticatedContext('anyone').firestore(), 'members', 'anyone'), { coach: 'A', joinedAt: 1 }))
    } finally {
      await env2.cleanup()
    }
  })
})
