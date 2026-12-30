import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCheck,
  FileText,
  Lock,
  MessageCircle,
  Paperclip,
  X,
} from 'lucide-react';
import type { AttachmentMeta, ChatMessage, Conversation, UserAccount } from '../../types';
import {
  formatBytes,
  formatDateSeparator,
  formatMessageTime,
  generateId,
} from '../../utils/formatters';
import { LogoMark } from '../Logo';

interface DiscussionsViewProps {
  currentUser: UserAccount | null;
  conversations: Conversation[];
  messages: ChatMessage[];
  onRequireAuth: (msg: string) => void;
  onStartConversation: () => string;
  onSendMessage: (conversationId: string, text: string, attachment?: AttachmentMeta) => void;
  onMarkRead: (conversationId: string) => void;
  onBack: () => void;
  onGoNewProject: () => void;
  onGoExplore: () => void;
  onNotifyToast: (msg: string) => void;
}

export function DiscussionsView({
  currentUser,
  conversations,
  messages,
  onRequireAuth,
  onStartConversation,
  onSendMessage,
  onMarkRead,
  onBack,
  onNotifyToast,
}: DiscussionsViewProps) {
  const [draft, setDraft] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<AttachmentMeta | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const myConv = currentUser
    ? conversations.find((c) => c.clientId === currentUser.id) ?? null
    : null;

  useEffect(() => {
    if (myConv && myConv.unreadByClient > 0) {
      onMarkRead(myConv.id);
    }
  }, [myConv, onMarkRead]);

  const threadMessages = myConv
    ? messages
        .filter((m) => m.conversationId === myConv.id)
        .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))
    : [];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length]);

  if (!currentUser) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 pb-28 text-center space-y-5 animate-ky-in">
        <div className="w-16 h-16 rounded-2xl bg-[#0F2A19] border border-[#20D65A]/40 flex items-center justify-center mx-auto text-[#20D65A]">
          <Lock className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display font-bold text-2xl text-white">Discussions privées</h1>
          <p className="text-sm text-[#9BA59F] leading-relaxed">
            Connectez-vous pour échanger en direct et en privé avec l’équipe KING YVAN au sujet de
            vos projets.
          </p>
        </div>
        <button
          onClick={() => onRequireAuth('Connectez-vous pour accéder à vos discussions privées.')}
          className="px-6 py-3 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] font-semibold text-sm transition-colors"
        >
          Se connecter
        </button>
      </div>
    );
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPendingAttachment({
      id: generateId('att'),
      name: file.name,
      size: file.size,
      type: file.type || 'application/octet-stream',
    });
    e.target.value = '';
  };

  const handleSend = (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.trim() && !pendingAttachment) return;
    const convId = myConv?.id ?? onStartConversation();
    onSendMessage(convId, draft, pendingAttachment ?? undefined);
    setDraft('');
    setPendingAttachment(null);
  };

  // Group messages by day label
  const groupedMessages: { label: string; items: ChatMessage[] }[] = [];
  for (const msg of threadMessages) {
    const label = formatDateSeparator(msg.createdAt);
    const last = groupedMessages[groupedMessages.length - 1];
    if (last && last.label === label) {
      last.items.push(msg);
    } else {
      groupedMessages.push({ label, items: [msg] });
    }
  }

  return (
    <div className="flex flex-col h-[calc(100dvh-4rem)] lg:h-[calc(100dvh-4rem)] lg:max-w-5xl lg:mx-auto lg:px-8 lg:py-6 animate-ky-in">
      <div className="flex-1 min-h-0 flex flex-col lg:rounded-3xl lg:border lg:border-[#1E2622] overflow-hidden bg-[#070A08] shadow-2xl">
        {/* Top Chat Header — faithful to attached screenshot */}
        <header className="relative h-16 px-3 sm:px-5 bg-[#0C100D] border-b border-[#1D2420] flex items-center justify-between gap-3 shrink-0 z-20">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              onClick={onBack}
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#E4ECE6] hover:bg-[#18201B] transition-colors shrink-0"
              aria-label="Retour"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="relative shrink-0">
              <div className="w-10 h-10 rounded-full bg-[#101613] border border-[#243029] flex items-center justify-center">
                <LogoMark className="w-6 h-5" />
              </div>
              <span
                className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#20D65A] border-2 border-[#0C100D]"
                aria-hidden="true"
              />
            </div>

            <div className="min-w-0">
              <h1 className="font-display font-bold text-sm sm:text-base text-white tracking-wide truncate leading-tight">
                KING YVAN
              </h1>
              <p className="hidden text-xs font-medium text-[#20D65A] leading-tight mt-0.5">
                En ligne
              </p>
            </div>
          </div>
        </header>

        {/* Message Feed */}
        <div
          className="flex-1 overflow-y-auto px-3.5 sm:px-6 py-4 space-y-3"
          style={{
            background:
              'radial-gradient(circle at 50% 0%, rgba(32,214,90,0.04) 0%, rgba(7,10,8,1) 55%)',
          }}
        >
          {groupedMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-3">
              <div className="inline-flex items-center px-3.5 py-1 rounded-full bg-[#151A17] border border-[#232B26] text-[11px] font-medium text-[#C8D3CC] mb-4">
                Aujourd&apos;hui
              </div>
              <MessageCircle className="w-9 h-9 text-[#20D65A]/55" />
              <p className="text-sm font-medium text-white">Aucun message pour le moment</p>
              <p className="text-xs text-[#8E9892] max-w-xs">
                Écrivez un message ou joignez un cahier des charges pour démarrer l’échange.
              </p>
            </div>
          ) : (
            groupedMessages.map((group) => (
              <div key={group.label} className="space-y-3">
                {/* Centered date pill — exact screenshot */}
                <div className="flex justify-center py-1">
                  <span className="inline-flex items-center px-3.5 py-1 rounded-full bg-[#151A17] border border-[#242C27] text-[11px] font-medium text-[#C8D3CC]">
                    {group.label}
                  </span>
                </div>

                {group.items.map((msg) => {
                  const isMine = msg.senderRole === 'client' && msg.senderId === currentUser.id;
                  const timeLabel = formatMessageTime(msg.createdAt);

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`relative max-w-[84%] sm:max-w-[70%] rounded-xl px-3.5 py-2.5 border shadow-sm ${
                          isMine
                            ? 'bg-[#0F2A19] border-[#1E4D2E] text-[#F1F7F3] rounded-tr-sm'
                            : 'bg-[#1B201D] border-[#28302B] text-[#EFF4F1] rounded-tl-sm'
                        }`}
                      >
                        {msg.attachment && (
                          <button
                            type="button"
                            onClick={() =>
                              onNotifyToast(`Aperçu du fichier : ${msg.attachment!.name}`)
                            }
                            className={`flex items-center gap-3 text-left w-full ${
                              msg.text ? 'mb-2 pb-2 border-b border-white/10' : ''
                            }`}
                          >
                            <div className="w-10 h-10 rounded-lg bg-[#20D65A]/15 border border-[#20D65A]/35 flex items-center justify-center shrink-0">
                              <FileText className="w-5 h-5 text-[#20D65A]" />
                            </div>
                            <div className="min-w-0 pr-2">
                              <p className="text-[13px] font-semibold text-white truncate">
                                {msg.attachment.name}
                              </p>
                              <p className="text-[11px] text-[#9BA59F] mt-0.5">
                                ({formatBytes(msg.attachment.size)})
                              </p>
                            </div>
                          </button>
                        )}

                        {msg.text && (
                          <p className="text-[14px] leading-[1.42] whitespace-pre-wrap break-words pr-1">
                            {msg.text}
                          </p>
                        )}

                        <div
                          className={`mt-1 flex items-center justify-end gap-1 text-[11px] tabular-nums ${
                            isMine ? 'text-[#8EC09F]' : 'text-[#8C9690]'
                          }`}
                        >
                          <span>{timeLabel}</span>
                          {isMine && <CheckCheck className="w-3.5 h-3.5 text-[#20D65A]" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        {/* Pending Attachment Preview Chip */}
        {pendingAttachment && (
          <div className="px-4 py-2 bg-[#0D1410] border-t border-[#1E2A22] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-[#20D65A] shrink-0" />
              <span className="text-xs font-medium text-white truncate">
                {pendingAttachment.name}
              </span>
              <span className="text-[11px] text-[#8E9892] shrink-0">
                ({formatBytes(pendingAttachment.size)})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPendingAttachment(null)}
              className="p-1 text-[#9BA59F] hover:text-white"
              aria-label="Retirer la pièce jointe"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Bottom Composer Bar — exact screenshot layout */}
        <form
          onSubmit={handleSend}
          className="px-2.5 sm:px-4 py-2.5 bg-[#0A0E0C] border-t border-[#1A211D] flex items-center gap-2 shrink-0"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-9 h-9 rounded-full flex items-center justify-center text-[#9BA59F] hover:text-white transition-colors shrink-0"
            aria-label="Joindre un document"
          >
            <Paperclip className="w-5 h-5" />
          </button>

          <div className="flex-1 min-w-0 flex items-center gap-1.5 rounded-full bg-[#121714] border border-[#262F2A] focus-within:border-[#20D65A]/60 px-4 py-1.5 transition-colors">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Écrire un message..."
              className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-[#848E88] focus:outline-none py-1"
            />
          </div>

          <button
            type="submit"
            disabled={!draft.trim() && !pendingAttachment}
            className="w-11 h-11 rounded-full bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-45 text-[#080A09] flex items-center justify-center transition-colors shrink-0 shadow-[0_6px_18px_-4px_rgba(32,214,90,0.45)]"
            aria-label="Envoyer le message"
          >
            <ArrowRight className="w-5 h-5 stroke-[2.4]" />
          </button>
        </form>
      </div>
    </div>
  );
}
