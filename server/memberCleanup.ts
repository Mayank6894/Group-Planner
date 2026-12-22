import type { Firestore, DocumentReference } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';

/**
 * Revoke event access only after reassigning open tasks. Work in bounded,
 * retryable transactions rather than overwriting a concurrent membership edit.
 * Completed tasks and expense records retain their historical attribution.
 */
export async function removeEventMember(
  db: Firestore,
  eventRef: DocumentReference,
  uid: string,
): Promise<'left' | 'missing' | 'owner' | 'not-member'> {
  for (;;) {
    const result = await db.runTransaction(async (tx) => {
      const event = (await tx.get(eventRef)).data();
      if (!event) return 'missing' as const;
      if (event.ownerId === uid) return 'owner' as const;
      if (!Array.isArray(event.participantIds) || !event.participantIds.includes(uid)) {
        return 'not-member' as const;
      }
      const openTasks = await tx.get(
        eventRef.collection('tasks').where('assigneeUid', '==', uid).where('completed', '==', false).limit(100),
      );
      for (const task of openTasks.docs) {
        tx.update(task.ref, {
          assigneeUid: event.ownerId,
          assigneeName: event.ownerName || 'Organizer',
          updatedAt: new Date(),
        });
      }
      if (openTasks.size === 100) return 'continue' as const;
      tx.update(eventRef, { participantIds: FieldValue.arrayRemove(uid), updatedAt: new Date() });
      tx.delete(eventRef.collection('participants').doc(uid));
      tx.delete(eventRef.collection('memberStates').doc(uid));
      return 'left' as const;
    });
    if (result !== 'continue') return result;
  }
}

/** Group removal is resumable and works with arbitrarily many reminders.
 * Once no event still contains the member, remove them from the group in the
 * same transaction that checks the remaining event query.
 */
export async function removeGroupMember(db: Firestore, groupId: string, uid: string, actorUid: string) {
  const groupRef = db.collection('groups').doc(groupId);
  const remaining = db.collection('events')
    .where('groupId', '==', groupId)
    .where('participantIds', 'array-contains', uid)
    .limit(25);
  for (;;) {
    const outcome = await db.runTransaction(async (tx) => {
      const group = (await tx.get(groupRef)).data();
      if (!group || group.ownerId === uid || !group.memberIds.includes(uid) ||
          (actorUid !== uid && actorUid !== group.ownerId)) {
        return { status: 'forbidden' as const };
      }
      const events = await tx.get(remaining);
      if (!events.empty) return { status: 'continue' as const, refs: events.docs.map(doc => doc.ref) };
      const names = { ...group.memberNames };
      delete names[uid];
      tx.update(groupRef, { memberIds: FieldValue.arrayRemove(uid), memberNames: names, updatedAt: new Date() });
      tx.delete(groupRef.collection('requests').doc(uid));
      return { status: 'ok' as const };
    });
    if (outcome.status !== 'continue') return outcome.status;
    for (const event of outcome.refs) {
      const result = await removeEventMember(db, event, uid);
      if (result === 'owner') throw new Error('Unexpected group reminder ownership; review database integrity.');
    }
  }
}
