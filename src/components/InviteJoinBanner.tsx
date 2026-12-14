import React, { useEffect, useState } from 'react';
import { arrayUnion, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { CheckCircle2, Link2, UserPlus, X } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { EventInvite, UserProfile } from '../types';

interface InviteJoinBannerProps {
  inviteCode: string | null;
  profile: UserProfile;
  onJoined: (eventId: string) => void;
  onDismiss: () => void;
}

export const InviteJoinBanner: React.FC<InviteJoinBannerProps> = ({
  inviteCode,
  profile,
  onJoined,
  onDismiss,
}) => {
  const [invite, setInvite] = useState<EventInvite | null>(null);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!inviteCode) {
      setInvite(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');

    const path = `invites/${inviteCode}`;
    getDoc(doc(db, 'invites', inviteCode))
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          setError('Invite link not found or expired.');
          setInvite(null);
          return;
        }
        const data = snap.data() as Omit<EventInvite, 'id'>;
        setInvite({ id: snap.id, ...data });
      })
      .catch((err) => {
        if (!active) return;
        setError('Unable to load invite details right now.');
        console.error(err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [inviteCode]);

  if (!inviteCode) return null;

  const handleAcceptInvite = async () => {
    if (!invite || invite.status !== 'pending') return;
    setJoining(true);
    setError('');
    try {
      const batch = writeBatch(db);
      const inviteRef = doc(db, 'invites', invite.id);
      const participantRef = doc(db, 'events', invite.eventId, 'participants', profile.uid);
      const eventRef = doc(db, 'events', invite.eventId);

      batch.update(inviteRef, {
        status: 'accepted',
        acceptedByUid: profile.uid,
        updatedAt: serverTimestamp(),
      });

      batch.set(participantRef, {
        uid: profile.uid,
        displayName: profile.fullName,
        role: invite.assignedRole,
        inviteCode: invite.id,
        canEditEvent: invite.canEditEvent,
        canAssignTasks: invite.canAssignTasks,
        canSplitExpenses: invite.canSplitExpenses,
        canUploadMedia: invite.canUploadMedia,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.update(eventRef, {
        participantIds: arrayUnion(profile.uid),
        updatedAt: serverTimestamp(),
      });

      const notifId = `join_${profile.uid}_${Date.now()}`;
      const notifRef = doc(db, 'users', invite.inviterId, 'notifications', notifId);
      batch.set(notifRef, {
        id: notifId,
        eventId: invite.eventId,
        senderUid: profile.uid,
        senderName: profile.fullName,
        title: 'Invitation accepted',
        message: `${profile.fullName} joined "${invite.eventTitle}" and synced the reminder.`,
        kind: 'invite',
        read: false,
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      // Fire real-time WebSocket push alert to inviter
      try {
        const token = await auth.currentUser?.getIdToken();
        if (token) {
          await fetch('/api/notify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              targetUids: [invite.inviterId],
              eventId: invite.eventId,
              title: 'Invitation accepted',
              body: `${profile.fullName} joined "${invite.eventTitle}".`,
              kind: 'invite',
            }),
          });
        }
      } catch {
        // Non-critical if offline
      }

      onJoined(invite.eventId);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `invites/${invite.id}`);
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="mb-6 rounded-2xl bg-[#E8F1EC] border border-[#C3D9CD] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-white border border-[#C3D9CD] flex items-center justify-center text-[#2D6A5E] shrink-0">
            <UserPlus className="w-5 h-5" />
          </div>
          <div>
            {loading && <p className="text-sm font-medium text-[#1A2421]">Checking invitation details...</p>}
            {error && <p className="text-sm font-medium text-[#9C2F2A]">{error}</p>}
            {!loading && invite && (
              <>
                <p className="text-xs font-medium text-[#2D6A5E]">
                  Group Invite from {invite.inviterName} · Role: {invite.assignedRole}
                </p>
                <h3 className="text-base font-semibold text-[#1A2421] mt-0.5">{invite.eventTitle}</h3>
                <p className="text-xs text-[#4F625B] mt-1">
                  Invited for {invite.inviteeName} ({invite.inviteePhoneMasked}). Accepting syncs this reminder, shared calendar, tasks, expenses, and media automatically across your devices.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {invite.status === 'pending' ? (
                    <button
                      type="button"
                      disabled={joining}
                      onClick={() => void handleAcceptInvite()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{joining ? 'Syncing reminder...' : 'Accept & Sync Reminder'}</span>
                    </button>
                  ) : invite.status === 'accepted' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2D6A5E]">
                      <Link2 className="w-4 h-4" />
                      This invitation has already been accepted.
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-[#9C2F2A]">This invitation was revoked by the organizer.</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss invite banner"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#4F625B] hover:bg-white/60"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
