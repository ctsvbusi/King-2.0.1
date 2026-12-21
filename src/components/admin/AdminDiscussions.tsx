import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Mail,
  MapPin,
  MessageCircle,
  Paperclip,
  Phone,
  Search,
  Smile,
  Star,
  User,
  X,
} from 'lucide-react';
import type {
  AttachmentMeta,
  ChatMessage,
  Conversation,
  ProjectRequest,
  UserAccount,
} from '../../types';
import {
  formatBytes,
  formatDateSeparator,
  formatFullDate,
  formatMessageTime,
  formatRelativeDate,
  generateId,
  getRequestStatusMeta,
} from '../../utils/formatters';
import { Avatar } from '../Avatar';

const QUICK_EMOJIS = ['👍', '🙌', '🚀', '✅', '💡', '📱', '🙏', '😊'];

type ConvFilter = 'all' | 'unread' | 'important' | 'archived';

interface AdminDiscussionsProps {
  conversations: Conversation[];
  messages: ChatMessage[];
  users: UserAccount[];
  requests: ProjectRequest[];
  initialConversationId?: string | null;
  onSendMessage: (conversationId: string, text: string, attachment?: AttachmentMeta) => void;
  onMarkRead: (conversationId: string) => void;
  onToggleImportant: (conversationId: string) => void;
  onToggleArchived: (conversationId: string) => void;
  onOpenRequest: (requestId: string) => void;
  onOpenUserProfile?: (userId: string) => void;
  onToast: (msg: string) => void;
}

export function AdminDiscussions({
  conversations,
  messages,
  users,
  requests,
  initialConversationId,
  onSendMessage,
  onMarkRead,
  onToggleImportant,
  onToggleArchived,
  onOpenRequest,
  onOpenUserProfile,
  onToast,
}: AdminDiscussionsProps) {
  const usersById = useMemo(() => {
    const map = new Map<string, UserAccount>();
    for (const u of users) map.set(u.id, u);
    return map;
  }, [users]);

  const [filter, setFilter] = useState<ConvFilter>('all');
  const [convSearch, setConvSearch] = useState('');
  const [msgSearchOpen, setMsgSearchOpen] = useState(false);
  const [msgSearch, setMsgSearch] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);

  const sorted = useMemo(
    () =>
      [...conversations].sort(
        (a, b) => +new Date(b.lastMessageAt) - +new Date(a.lastMessageAt),
      ),
    [conversations],
  );

  const counts = useMemo(() => {
    const nonArchived = sorted.filter((c) => !c.archived);
    return {
      all: nonArchived.length,
      unread: nonArchived.filter((c) => c.unreadByAdmin > 0).length,
      important: nonArchived.filter((c) => Boolean(c.isImportant)).length,
      archived: sorted.filter((c) => Boolean(c.archived)).length,
    };
  }, [sorted]);

  const filteredConvs = useMemo(() => {
    const q = convSearch.trim().toLowerCase();
    return sorted.filter((c) => {
      if (filter === 'archived') {
        if (!c.archived) return false;
      } else {
        if (c.archived) return false;
        if (filter === 'unread' && c.unreadByAdmin <= 0) return false;
        if (filter === 'important' && !c.isImportant) return false;
      }
      if (
        q &&
        !`${c.clientName} ${c.subject} ${c.lastMessageText}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [sorted, filter, convSearch]);

  const [selectedId, setSelectedId] = useState<string | null>(
    initialConversationId ?? sorted[0]?.id ?? null,
  );
  const [mobileShowThread, setMobileShowThread] = useState<boolean>(Boolean(initialConversationId));
  const [draft, setDraft] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<AttachmentMeta | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialConversationId) {
      setSelectedId(initialConversationId);
      setMobileShowThread(true);
    }
  }, [initialConversationId]);

  const activeConv =
    filteredConvs.find((c) => c.id === selectedId) ??
    sorted.find((c) => c.id === selectedId) ??
    filteredConvs[0] ??
    null;
  const activeClient = activeConv ? usersById.get(activeConv.clientId) : undefined;
  const activeClientRequests = activeConv
    ? requests
        .filter((r) => r.clientId === activeConv.clientId)
        .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    : [];

  useEffect(() => {
    if (activeConv && activeConv.unreadByAdmin > 0) {
      onMarkRead(activeConv.id);
    }
  }, [activeConv, onMarkRead]);

  const thread = useMemo(() => {
    if (!activeConv) return [];
    const q = msgSearch.trim().toLowerCase();
    return messages
      .filter((m) => m.conversationId === activeConv.id)
      .filter((m) => {
        if (!q) return true;
        return `${m.text} ${m.attachment?.name ?? ''}`.toLowerCase().includes(q);
      })
      .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  }, [activeConv, messages, msgSearch]);

  useEffect(() => {
    if (!msgSearch.trim()) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [thread.length, msgSearch]);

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

  const handleSend = (e: FormEvent) => {
    e.preventDefault();
    if (!activeConv || (!draft.trim() && !pendingAttachment)) return;
    onSendMessage(activeConv.id, draft, pendingAttachment ?? undefined);
    setDraft('');
    setPendingAttachment(null);
    setEmojiOpen(false);
  };

  const grouped: { label: string; items: ChatMessage[] }[] = [];
  for (const msg of thread) {
    const label = formatDateSeparator(msg.createdAt);
    const last = grouped[grouped.length - 1];
    if (last && last.label === label) last.items.push(msg);
    else grouped.push({ label, items: [msg] });
  }

  const filterTabs: { id: ConvFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Toutes', count: counts.all },
    { id: 'unread', label: 'Non lues', count: counts.unread },
    { id: 'important', label: 'Importantes', count: counts.important },
    { id: 'archived', label: 'Archivées', count: counts.archived },
  ];

  return (
    <div className="w-full h-full flex min-h-0 min-w-0 bg-[#070A08] animate-ky-in">
      {/* Conversations list */}
      <div
        className={`${
          mobileShowThread ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-[320px] xl:w-[360px] shrink-0 h-full bg-[#101412] lg:border-r lg:border-[#1D2420] overflow-hidden flex-col min-h-0`}
      >
        <div className="px-3.5 pt-3.5 pb-2.5 border-b border-[#1E2521] space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#78827C] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              placeholder="Rechercher une conversation..."
              className="w-full rounded-xl bg-[#0B0F0C] border border-[#242D28] pl-9 pr-3 py-2 text-xs text-white placeholder:text-[#6E7872] focus:border-[#20D65A] outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {filterTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  filter === t.id
                    ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09] font-semibold'
                    : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:text-white'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>
        </div>

        <div className="p-2 flex-1 overflow-y-auto space-y-1 min-h-0">
          {filteredConvs.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2">
              <MessageCircle className="w-7 h-7 text-[#20D65A]/50" />
              <p className="text-xs text-[#9BA59F]">Aucune conversation dans cette vue.</p>
            </div>
          ) : (
            filteredConvs.map((conv) => {
              const active = activeConv?.id === conv.id;
              const client = usersById.get(conv.clientId);
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(conv.id);
                    setMobileShowThread(true);
                  }}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                    active
                      ? 'bg-[#0F2A19] border-[#20D65A]/45'
                      : 'bg-transparent border-transparent hover:bg-[#19201C]'
                  }`}
                >
                  <Avatar
                    initials={client?.avatarInitials ?? conv.clientAvatarInitials}
                    color={client?.avatarColor ?? conv.clientAvatarColor}
                    avatarUrl={client?.avatarUrl}
                    name={client?.name ?? conv.clientName}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-sm font-semibold text-white truncate">
                          {client?.name ?? conv.clientName}
                        </span>
                        {conv.isImportant && (
                          <Star className="w-3 h-3 text-[#FBBF24] fill-[#FBBF24] shrink-0" />
                        )}
                        {client?.verified && (
                          <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#38BDF8] text-[#080A09] shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-[#6E7872] shrink-0 tabular-nums">
                        {formatRelativeDate(conv.lastMessageAt)}
                      </span>
                    </div>
                    <p className="text-xs text-[#9BA59F] truncate mt-0.5">
                      {conv.lastMessageText || 'Pièce jointe'}
                    </p>
                  </div>
                  {conv.unreadByAdmin > 0 && (
                    <span className="w-5 h-5 rounded-full bg-[#20D65A] text-[#080A09] text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {conv.unreadByAdmin}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Thread */}
      <div
        className={`${
          mobileShowThread ? 'flex' : 'hidden lg:flex'
        } flex-1 min-w-0 h-full bg-[#070A08] overflow-hidden flex-col min-h-0`}
      >
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-2.5">
            <MessageCircle className="w-9 h-9 text-[#20D65A]/55" />
            <p className="text-sm font-medium text-white">Sélectionnez une conversation</p>
            <p className="text-xs text-[#8E9892] max-w-xs">
              Choisissez un client dans la liste pour consulter l’historique et répondre.
            </p>
          </div>
        ) : (
          <>
            <div className="h-16 px-3 sm:px-5 border-b border-[#1D2420] bg-[#0C100D] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowThread(false)}
                  className="lg:hidden w-9 h-9 rounded-full flex items-center justify-center text-[#E4ECE6] hover:bg-[#18201B] transition-colors shrink-0"
                  aria-label="Retour aux conversations"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="relative shrink-0">
                  <Avatar
                    initials={activeClient?.avatarInitials ?? activeConv.clientAvatarInitials}
                    color={activeClient?.avatarColor ?? activeConv.clientAvatarColor}
                    avatarUrl={activeClient?.avatarUrl}
                    name={activeClient?.name ?? activeConv.clientName}
                    size="sm"
                  />
                  <span
                    className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#20D65A] border-2 border-[#0C100D]"
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="font-display font-bold text-sm sm:text-base text-white truncate leading-tight">
                      {activeClient?.name ?? activeConv.clientName}
                    </p>
                    {activeClient?.verified && (
                      <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#38BDF8] text-[#080A09] shrink-0">
                        <Check className="w-2.5 h-2.5 stroke-[3.2]" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-[#20D65A] truncate leading-tight mt-0.5">
                    {activeConv.subject}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMsgSearchOpen((v) => !v);
                    if (msgSearchOpen) setMsgSearch('');
                  }}
                  className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                    msgSearchOpen
                      ? 'bg-[#15281C] text-[#20D65A]'
                      : 'text-[#9BA59F] hover:text-white hover:bg-[#18201B]'
                  }`}
                  title="Rechercher dans les messages"
                  aria-label="Rechercher dans les messages"
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleImportant(activeConv.id);
                    onToast(
                      activeConv.isImportant
                        ? 'Conversation retirée des importantes.'
                        : 'Conversation marquée comme importante.',
                    );
                  }}
                  className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                    activeConv.isImportant
                      ? 'bg-[#2B2210] text-[#FBBF24]'
                      : 'text-[#9BA59F] hover:text-[#FBBF24] hover:bg-[#18201B]'
                  }`}
                  title={activeConv.isImportant ? 'Retirer des importantes' : 'Marquer importante'}
                  aria-label="Marquer importante"
                >
                  <Star className={`w-4 h-4 ${activeConv.isImportant ? 'fill-current' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleArchived(activeConv.id);
                    onToast(
                      activeConv.archived ? 'Conversation restaurée.' : 'Conversation archivée.',
                    );
                  }}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9BA59F] hover:text-white hover:bg-[#18201B] transition-colors"
                  title={activeConv.archived ? 'Restaurer' : 'Archiver'}
                  aria-label={activeConv.archived ? 'Restaurer' : 'Archiver'}
                >
                  {activeConv.archived ? (
                    <ArchiveRestore className="w-4 h-4 text-[#20D65A]" />
                  ) : (
                    <Archive className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setInfoOpen((v) => !v)}
                  className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                    infoOpen
                      ? 'bg-[#15281C] text-[#20D65A]'
                      : 'text-[#9BA59F] hover:text-white hover:bg-[#18201B]'
                  }`}
                  title="Informations client"
                  aria-label="Informations client"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </div>

            {msgSearchOpen && (
              <div className="px-4 py-2 bg-[#0F1411] border-b border-[#1E2622] flex items-center gap-2 shrink-0">
                <Search className="w-3.5 h-3.5 text-[#78827C] shrink-0" />
                <input
                  type="search"
                  autoFocus
                  value={msgSearch}
                  onChange={(e) => setMsgSearch(e.target.value)}
                  placeholder="Rechercher dans cette conversation..."
                  className="flex-1 bg-transparent text-xs text-white placeholder:text-[#6E7872] outline-none"
                />
                {msgSearch && (
                  <button
                    type="button"
                    onClick={() => setMsgSearch('')}
                    className="text-[11px] text-[#9BA59F] hover:text-white"
                  >
                    Effacer
                  </button>
                )}
              </div>
            )}

            <div
              className="flex-1 overflow-y-auto px-3.5 sm:px-6 py-4 space-y-3"
              style={{
                background:
                  'radial-gradient(circle at 50% 0%, rgba(32,214,90,0.04) 0%, rgba(7,10,8,1) 55%)',
              }}
            >
              {grouped.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-3">
                  <MessageCircle className="w-9 h-9 text-[#20D65A]/55" />
                  <p className="text-sm font-medium text-white">
                    {msgSearch.trim()
                      ? 'Aucun message ne correspond à votre recherche.'
                      : 'Aucun message pour le moment'}
                  </p>
                </div>
              ) : (
                grouped.map((group) => (
                  <div key={group.label} className="space-y-3">
                    <div className="flex justify-center py-1">
                      <span className="inline-flex items-center px-3.5 py-1 rounded-full bg-[#151A17] border border-[#242C27] text-[11px] font-medium text-[#C8D3CC]">
                        {group.label}
                      </span>
                    </div>
                    {group.items.map((msg) => {
                      const isAdmin = msg.senderRole === 'admin';
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isAdmin ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`relative max-w-[84%] sm:max-w-[70%] rounded-xl px-3.5 py-2.5 border shadow-sm ${
                              isAdmin
                                ? 'bg-[#0F2A19] border-[#1E4D2E] text-[#F1F7F3] rounded-tr-sm'
                                : 'bg-[#1B201D] border-[#28302B] text-[#EFF4F1] rounded-tl-sm'
                            }`}
                          >
                            {msg.attachment && (
                              <button
                                type="button"
                                onClick={() =>
                                  onToast(`Aperçu du fichier : ${msg.attachment!.name}`)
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
                                isAdmin ? 'text-[#8EC09F]' : 'text-[#8C9690]'
                              }`}
                            >
                              <span>{formatMessageTime(msg.createdAt)}</span>
                              {isAdmin && <CheckCheck className="w-3.5 h-3.5 text-[#20D65A]" />}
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

            {emojiOpen && (
              <div className="px-4 py-2 bg-[#0F1411] border-t border-[#1E2622] flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setDraft((d) => `${d}${em}`)}
                    className="w-9 h-9 rounded-full bg-[#171E1A] hover:bg-[#212B25] flex items-center justify-center text-lg shrink-0"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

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
                aria-label="Joindre un fichier"
              >
                <Paperclip className="w-5 h-5" />
              </button>
              <div className="flex-1 min-w-0 flex items-center gap-1.5 rounded-full bg-[#121714] border border-[#262F2A] focus-within:border-[#20D65A]/60 pl-4 pr-2 py-1.5 transition-colors">
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Répondre à ${activeClient?.name ?? activeConv.clientName}...`}
                  className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-[#848E88] focus:outline-none py-1"
                />
                <button
                  type="button"
                  onClick={() => setEmojiOpen((v) => !v)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                    emojiOpen ? 'text-[#20D65A]' : 'text-[#9BA59F] hover:text-white'
                  }`}
                  aria-label="Émojis"
                >
                  <Smile className="w-[19px] h-[19px]" />
                </button>
              </div>
              <button
                type="submit"
                disabled={!draft.trim() && !pendingAttachment}
                className="w-11 h-11 rounded-full bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-45 text-[#080A09] flex items-center justify-center transition-colors shrink-0 shadow-[0_6px_18px_-4px_rgba(32,214,90,0.45)]"
                aria-label="Envoyer"
              >
                <ArrowRight className="w-5 h-5 stroke-[2.4]" />
              </button>
            </form>
          </>
        )}
      </div>

      {/* Toggleable Client Info Panel */}
      {infoOpen && activeConv && (
        <aside className="fixed inset-y-0 right-0 z-40 w-[300px] xl:static xl:z-auto xl:w-[300px] shrink-0 h-full bg-[#101412] border-l border-[#1D2420] flex flex-col overflow-hidden shadow-2xl xl:shadow-none">
          <div className="h-16 px-4 border-b border-[#1E2521] flex items-center justify-between shrink-0">
            <h3 className="font-display font-semibold text-sm text-white">Informations client</h3>
            <button
              type="button"
              onClick={() => setInfoOpen(false)}
              className="w-8 h-8 rounded-lg bg-[#161C18] border border-[#26302B] flex items-center justify-center text-[#9BA59F] hover:text-white"
              aria-label="Fermer le panneau"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            <div className="flex flex-col items-center text-center space-y-2">
              <Avatar
                initials={activeClient?.avatarInitials ?? activeConv.clientAvatarInitials}
                color={activeClient?.avatarColor ?? activeConv.clientAvatarColor}
                avatarUrl={activeClient?.avatarUrl}
                name={activeClient?.name ?? activeConv.clientName}
                size="lg"
                verified={activeClient?.verified}
              />
              <div>
                <p className="font-display font-bold text-sm text-white">
                  {activeClient?.name ?? activeConv.clientName}
                </p>
                <p className="text-xs text-[#9BA59F]">
                  {activeClient?.handle ?? activeConv.clientHandle}
                </p>
              </div>
              {activeClient && (activeClient.deletedAt || activeClient.status === 'suspended') && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                    activeClient.deletedAt
                      ? 'bg-[#251A1A] border-[#4A2C2C] text-[#FCA5A5]'
                      : 'bg-[#2A1515] border-[#4A2222] text-[#F87171]'
                  }`}
                >
                  {activeClient.deletedAt ? 'Compte supprimé' : 'Compte suspendu'}
                </span>
              )}
            </div>

            {activeClient && (
              <div className="space-y-2.5">
                <div className="rounded-xl bg-[#0B0F0C] border border-[#202924] p-3.5 space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-[#C8D3CC]">
                    <Mail className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                    <span className="truncate">{activeClient.email}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#C8D3CC]">
                    <Phone className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                    <span>{activeClient.phone || 'Non renseigné'}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#C8D3CC]">
                    <MapPin className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                    <span className="truncate">{activeClient.location}</span>
                  </div>
                  {activeClient.website && (
                    <div className="flex items-center gap-2 text-[#C8D3CC]">
                      <ExternalLink className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                      <span className="text-[#20D65A] truncate">{activeClient.website}</span>
                    </div>
                  )}
                </div>

                {onOpenUserProfile && (
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile(activeClient.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#161C18] border border-[#26302B] hover:border-[#20D65A] text-white text-xs font-medium transition-colors"
                  >
                    <User className="w-3.5 h-3.5 text-[#20D65A]" />
                    Voir le profil complet
                  </button>
                )}
              </div>
            )}

            <div className="space-y-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA59F]">
                Demandes du client ({activeClientRequests.length})
              </h4>
              {activeClientRequests.length === 0 ? (
                <p className="text-xs text-[#6E7872]">Aucune demande enregistrée.</p>
              ) : (
                <div className="space-y-2">
                  {activeClientRequests.map((req) => {
                    const st = getRequestStatusMeta(req.status);
                    return (
                      <button
                        key={req.id}
                        type="button"
                        onClick={() => onOpenRequest(req.id)}
                        className="w-full text-left rounded-xl bg-[#0B0F0C] border border-[#202924] hover:border-[#20D65A]/45 p-3 space-y-1.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-[#78827C] truncate">
                            {req.code}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9.5px] font-medium border shrink-0 ${st.bgClass} ${st.textClass}`}
                          >
                            {st.label}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-white truncate">
                          {req.projectName}
                        </p>
                        <p className="text-[10px] text-[#8E9892] truncate">
                          {req.projectSubtype ||
                            (req.type === 'application' ? 'Application' : 'Site web')}{' '}
                          · {formatFullDate(req.createdAt)}
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-[10px] font-semibold text-[#20D65A] tabular-nums truncate">
                            {req.budget}
                          </span>
                          {req.clientValidation === 'approved' && (
                            <span className="inline-flex items-center gap-0.5 text-[9.5px] font-semibold text-[#7EF0A2] shrink-0">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              Validé
                            </span>
                          )}
                          {req.clientValidation === 'changes_requested' && (
                            <span className="inline-flex items-center gap-0.5 text-[9.5px] font-semibold text-[#FCD34D] shrink-0">
                              <AlertCircle className="w-2.5 h-2.5" />
                              À ajuster
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
