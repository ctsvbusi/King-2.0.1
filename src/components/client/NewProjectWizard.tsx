import { useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Globe,
  Info,
  Layers,
  Paperclip,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type { ActionResult, CreateRequestInput } from '../../hooks/usePlatformStore';
import type { AttachmentMeta, ProjectItem, ProjectRequest, ProjectType, UserAccount } from '../../types';
import {
  BUDGET_OPTIONS,
  formatBytes,
  generateId,
  TIMELINE_OPTIONS,
} from '../../utils/formatters';
import { verifyFormSubmissionGuard } from '../../utils/buildApi';
import { ProjectCardPoster } from '../ProjectCardPoster';
import { SecurityHoneypot, useFormSecurityChallenge } from '../SecurityHoneypot';

interface NewProjectWizardProps {
  currentUser: UserAccount | null;
  initialDraft?: {
    type?: ProjectType;
    projectName?: string;
    description?: string;
    referenceProject?: ProjectItem;
  };
  responseSlaText: string;
  onRequireAuth: (message: string, mode?: 'login' | 'register') => void;
  onSubmitRequest: (input: CreateRequestInput) => ActionResult<ProjectRequest>;
  onGoHome: () => void;
  onGoProfile: () => void;
}

const STEP_LABELS = [
  'Étape 1 — Type de création',
  'Étape 2 — Cahier des charges',
  'Étape 3 — Délai de réalisation',
  'Étape 4 — Votre budget',
];

interface ProjectTypeOption {
  id: string;
  label: string;
  description: string;
  baseType: ProjectType;
  icon: typeof Layers;
}

const PROJECT_TYPE_OPTIONS: ProjectTypeOption[] = [
  {
    id: 'app-mobile',
    label: 'Application',
    description: 'Mobile iOS, Android ou web interactive.',
    baseType: 'application',
    icon: Smartphone,
  },
  {
    id: 'ecommerce',
    label: 'Site e-commerce',
    description: 'Boutique en ligne, panier et paiements.',
    baseType: 'website',
    icon: ShoppingBag,
  },
  {
    id: 'site-vitrine',
    label: 'Site vitrine',
    description: 'Entreprise, portfolio ou marque.',
    baseType: 'website',
    icon: Globe,
  },
  {
    id: 'autre',
    label: 'Autre projet',
    description: 'Concept sur mesure ou plateforme unique.',
    baseType: 'website',
    icon: Layers,
  },
];

export function NewProjectWizard({
  currentUser,
  initialDraft,
  responseSlaText,
  onRequireAuth,
  onSubmitRequest,
  onGoHome,
  onGoProfile,
}: NewProjectWizardProps) {
  const [step, setStep] = useState(1);
  const [selectedOptionId, setSelectedOptionId] = useState<string>(
    initialDraft?.type === 'website' ? 'site-vitrine' : 'app-mobile'
  );
  const [projectName, setProjectName] = useState(initialDraft?.projectName ?? '');
  const [description, setDescription] = useState(initialDraft?.description ?? '');
  const [referenceProject, setReferenceProject] = useState<ProjectItem | null>(
    initialDraft?.referenceProject ?? null,
  );
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [timeline, setTimeline] = useState<string>('2 à 4 semaines');
  const [budget, setBudget] = useState<string>('500 000 à 1 000 000 FCFA');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedRequest, setSubmittedRequest] = useState<ProjectRequest | null>(null);
  const formGuard = useFormSecurityChallenge(true);

  const selectedOption =
    PROJECT_TYPE_OPTIONS.find((opt) => opt.id === selectedOptionId) ?? PROJECT_TYPE_OPTIONS[0];

  const handleFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    const added: AttachmentMeta[] = Array.from(files).map((f) => ({
      id: generateId('att'),
      name: f.name,
      size: f.size,
      type: f.type || 'application/octet-stream',
    }));
    setAttachments((prev) => [...prev, ...added].slice(0, 5));
    e.target.value = '';
  };

  const handleNext = () => {
    setError(null);
    if (!currentUser) {
      onRequireAuth('Créez un compte pour soumettre votre projet.', 'register');
      return;
    }
    if (step === 2) {
      if (!projectName.trim()) {
        setError('Veuillez indiquer le nom du projet.');
        return;
      }
      if (description.trim().length < 15) {
        setError('Décrivez brièvement votre idée (15 caractères minimum).');
        return;
      }
    }
    if (step < 4) {
      setStep((s) => s + 1);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setError(null);
    if (!currentUser) {
      onRequireAuth('Créez un compte pour soumettre votre projet.', 'register');
      return;
    }
    setSubmitting(true);
    try {
      const guard = await verifyFormSubmissionGuard({
        formName: 'project_request',
        website_url_hp: formGuard.honeypotValue,
        challengeToken: formGuard.challengeToken,
      });
      if (!guard.ok) {
        setError(guard.error || 'Vérification anti-robot refusée. Veuillez réessayer.');
        void formGuard.refreshChallenge();
        return;
      }
      const res = onSubmitRequest({
        type: selectedOption.baseType,
        projectSubtype: selectedOption.label,
        projectName,
        description,
        objectives: '',
        featuresText: '',
        inspirationLinks: '',
        attachments,
        timeline,
        budget,
        ...(referenceProject
          ? {
              referenceProjectId: referenceProject.id,
              referenceProjectTitle: referenceProject.title,
              referenceProjectType: referenceProject.type,
              referenceProjectCategory: referenceProject.category,
            }
          : {}),
      });
      if (!res.ok || !res.data) {
        setError(res.error || 'Impossible d’enregistrer votre demande.');
        return;
      }
      setSubmittedRequest(res.data);
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedRequest) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 pb-28 animate-ky-in text-center space-y-6">
        <div className="w-20 h-20 rounded-3xl bg-[#102E1A] border border-[#20D65A]/50 flex items-center justify-center mx-auto shadow-[0_0_50px_-10px_rgba(32,214,90,0.45)]">
          <CheckCircle2 className="w-10 h-10 text-[#20D65A]" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-mono text-[#20D65A] tracking-wider uppercase">
            Demande {submittedRequest.code}
          </p>
          <h1 className="font-display font-bold text-2xl sm:text-3xl text-white">
            Demande envoyée avec succès
          </h1>
          <p className="text-sm text-[#C8D3CC] max-w-md mx-auto leading-relaxed">
            Merci ! {responseSlaText || 'Vous serez contacté sous 24 heures.'}
          </p>
          <p className="text-xs text-[#78827C] max-w-md mx-auto">
            Important : le délai de 24 heures correspond au délai de réponse souhaité, et non à un
            délai garanti de réalisation du projet.
          </p>
        </div>

        <div className="rounded-2xl bg-[#141816] border border-[#222925] p-5 text-left space-y-2.5 text-sm">
          <div className="flex justify-between">
            <span className="text-[#9BA59F]">Projet</span>
            <span className="font-semibold text-white">{submittedRequest.projectName}</span>
          </div>
          {submittedRequest.referenceProjectTitle && (
            <div className="flex justify-between gap-3">
              <span className="text-[#9BA59F] shrink-0">Modèle de référence</span>
              <span className="text-[#20D65A] font-medium text-right truncate">
                {submittedRequest.referenceProjectTitle}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-[#9BA59F]">Type</span>
            <span className="text-white">
              {submittedRequest.projectSubtype ||
                (submittedRequest.type === 'application' ? 'Application' : 'Site web')}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9BA59F]">Délai souhaité</span>
            <span className="text-white">{submittedRequest.timeline}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9BA59F]">Budget estimé</span>
            <span className="text-[#20D65A] font-medium">{submittedRequest.budget}</span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <button
            onClick={onGoProfile}
            className="flex-1 py-3.5 px-4 rounded-xl bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] font-semibold text-sm transition-colors"
          >
            Retrouver ma demande
          </button>
          <button
            onClick={onGoHome}
            className="flex-1 py-3.5 px-4 rounded-xl border border-[#2B352F] bg-[#141816] text-white hover:bg-[#1C231F] font-medium text-sm transition-colors"
          >
            Retour à l’accueil
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 lg:px-8 py-5 pb-28 lg:pb-12 space-y-6 animate-ky-in">
      <SecurityHoneypot
        value={formGuard.honeypotValue}
        onChange={formGuard.setHoneypotValue}
      />
      {/* Wizard Top Bar */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => (step > 1 ? setStep((s) => s - 1) : onGoHome())}
          className="w-10 h-10 rounded-xl bg-[#141816] border border-[#222925] flex items-center justify-center text-[#C8D3CC] hover:text-white transition-colors"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-display font-semibold text-base text-white">Nouveau projet</h1>
        <span className="w-10 text-right text-xs font-mono text-[#9BA59F] tabular-nums">
          {step}/4
        </span>
      </div>

      {/* 4-segment Progress Indicator — exact mockup #2 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-white">{STEP_LABELS[step - 1]}</span>
          <span className="text-[#9BA59F]">Étape {step} sur 4</span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full transition-colors ${
                idx <= step ? 'bg-[#20D65A]' : 'bg-[#222925]'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Reference Model Card (sent to admin with the request) */}
      {referenceProject && (
        <div className="flex items-center gap-3.5 rounded-2xl bg-[#0F2417] border border-[#20D65A]/40 p-3 sm:p-3.5">
          <div className="w-16 h-12 rounded-xl overflow-hidden border border-[#20D65A]/30 shrink-0">
            <ProjectCardPoster project={referenceProject} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#20D65A]">
              <Sparkles className="w-3 h-3 shrink-0" />
              Modèle de référence joint
            </p>
            <p className="font-display font-semibold text-sm text-white truncate">
              {referenceProject.title}
            </p>
            <p className="text-[11px] text-[#9BD4AE] truncate">
              {referenceProject.category ||
                (referenceProject.type === 'application' ? 'Application' : 'Site web')}{' '}
              · Transmis à l’administrateur
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReferenceProject(null)}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9BD4AE] hover:text-white hover:bg-white/10 transition-colors shrink-0"
            aria-label="Retirer le modèle de référence"
            title="Retirer le modèle de référence"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Step Content */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="space-y-1.5">
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white">
              Quel type de projet souhaitez-vous réaliser ?
            </h2>
            <p className="text-sm text-[#9BA59F]">
              Choisissez le type de création qui correspond à votre idée.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
            {PROJECT_TYPE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const isSelected = selectedOptionId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedOptionId(opt.id)}
                  className={`relative p-4 sm:p-5 rounded-2xl border text-center flex flex-col items-center gap-3 transition-all ${
                    isSelected
                      ? 'bg-[#0F2417] border-[#20D65A] shadow-[0_0_30px_-10px_rgba(32,214,90,0.45)]'
                      : 'bg-[#141816] border-[#242D28] hover:border-[#344139]'
                  }`}
                >
                  {isSelected && (
                    <span className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full bg-[#20D65A] text-[#080A09] flex items-center justify-center">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                      isSelected
                        ? 'bg-[#20D65A]/20 text-[#20D65A]'
                        : 'bg-[#1C231F] text-[#9BA59F]'
                    }`}
                  >
                    <Icon className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="font-display font-bold text-xs sm:text-sm tracking-wide text-white uppercase">
                      {opt.label}
                    </div>
                    <p className="text-[11px] sm:text-xs text-[#9BA59F] mt-1 leading-relaxed">
                      {opt.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <div className="space-y-1.5">
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white">
              Présentez-nous votre idée.
            </h2>
            <p className="text-sm text-[#9BA59F]">
              Décrivez ce que vous souhaitez construire et les fonctionnalités dont vous avez besoin.
            </p>
          </div>

          <div className="space-y-4">
            <label className="block">
              <span className="block text-[11px] font-semibold tracking-wider text-[#9BA59F] uppercase mb-1.5">
                Nom du projet
              </span>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Ex. MyDelivery App"
                className="w-full rounded-xl bg-[#141816] border border-[#242D28] px-4 py-3 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold tracking-wider text-[#9BA59F] uppercase mb-1.5">
                Description détaillée de l’idée
              </span>
              <textarea
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Une application mobile de livraison de repas et courses à domicile avec géolocalisation..."
                className="w-full rounded-xl bg-[#141816] border border-[#242D28] px-4 py-3 text-sm text-white placeholder:text-[#5F6963] focus:border-[#20D65A] outline-none resize-none"
              />
            </label>

            {/* File upload dropzone */}
            <div className="space-y-2">
              <span className="block text-[11px] font-semibold tracking-wider text-[#9BA59F] uppercase">
                Pièces jointes (facultatif)
              </span>
              <label className="flex flex-col items-center justify-center gap-2 p-5 rounded-xl border border-dashed border-[#2F3B34] bg-[#101412] hover:border-[#20D65A]/60 cursor-pointer transition-colors text-center">
                <UploadCloud className="w-6 h-6 text-[#20D65A]" />
                <span className="text-xs text-[#C8D3CC]">
                  Ajouter des documents ou images (.pdf, .png, .jpg)
                </span>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={handleFileSelect}
                  className="hidden"
                />
              </label>

              {attachments.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {attachments.map((file) => (
                    <li
                      key={file.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#141816] border border-[#222925] text-xs"
                    >
                      <span className="flex items-center gap-2 text-white truncate">
                        <Paperclip className="w-3.5 h-3.5 text-[#20D65A] shrink-0" />
                        <span className="truncate">{file.name}</span>
                        <span className="text-[#6E7872] font-mono shrink-0">
                          {formatBytes(file.size)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== file.id))}
                        className="p-1 text-[#9BA59F] hover:text-[#F87171]"
                        aria-label={`Retirer ${file.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-5">
          <div className="space-y-1.5">
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white">
              Dans quel délai souhaitez-vous réaliser votre projet ?
            </h2>
            <p className="text-sm text-[#9BA59F]">
              Indiquez le temps que vous aimeriez consacrer à la réalisation de votre projet.
            </p>
          </div>

          <div className="space-y-2.5">
            {TIMELINE_OPTIONS.map((option) => {
              const selected = timeline === option;
              const isUrgent = option === 'Urgent';
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setTimeline(option)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border text-left transition-all ${
                    selected
                      ? 'bg-[#0F2417] border-[#20D65A] text-white'
                      : 'bg-[#141816] border-[#242D28] text-[#C8D3CC] hover:border-[#35433B]'
                  }`}
                >
                  <span className="flex items-center gap-3 text-sm font-medium">
                    {isUrgent ? (
                      <Clock className={`w-4 h-4 ${selected ? 'text-[#20D65A]' : 'text-[#78827C]'}`} />
                    ) : (
                      <Calendar
                        className={`w-4 h-4 ${selected ? 'text-[#20D65A]' : 'text-[#78827C]'}`}
                      />
                    )}
                    {option}
                  </span>
                  {selected && (
                    <span className="w-5 h-5 rounded-full bg-[#20D65A] text-[#080A09] flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="flex items-start gap-2 text-xs text-[#78827C] pt-1">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#6E7872]" />
            Ce délai est une préférence. Le délai final sera défini après étude de votre demande.
          </p>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-5">
          <div className="space-y-1.5">
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white">
              Quel budget prévoyez-vous pour ce projet ?
            </h2>
            <p className="text-sm text-[#9BA59F]">
              Cela nous permettra de mieux adapter notre proposition à vos possibilités.
            </p>
          </div>

          <div className="space-y-2.5">
            {BUDGET_OPTIONS.map((option) => {
              const selected = budget === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setBudget(option)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border text-left transition-all ${
                    selected
                      ? 'bg-[#0F2417] border-[#20D65A] text-white'
                      : 'bg-[#141816] border-[#242D28] text-[#C8D3CC] hover:border-[#35433B]'
                  }`}
                >
                  <span className="flex items-center gap-3 text-sm font-medium">
                    <span
                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected ? 'border-[#20D65A]' : 'border-[#4D5952]'
                      }`}
                    >
                      {selected && <span className="w-2 h-2 rounded-full bg-[#20D65A]" />}
                    </span>
                    <span className="tabular-nums">{option}</span>
                  </span>
                  {selected && (
                    <span className="w-5 h-5 rounded-full bg-[#20D65A] text-[#080A09] flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div
          className="rounded-xl bg-[#2A1515] border border-[#4A2222] px-4 py-3 text-xs text-[#FCA5A5]"
          role="alert"
        >
          {error}
        </div>
      )}

      {/* Navigation Buttons — exact mockup #2 */}
      <div className="flex items-center gap-3 pt-2">
        {step > 1 && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setStep((s) => s - 1);
            }}
            className="flex-1 py-3.5 px-4 rounded-xl border border-[#2B352F] bg-[#141816] hover:bg-[#1C231F] text-white text-sm font-medium transition-colors"
          >
            Retour
          </button>
        )}
        <button
          type="button"
          disabled={submitting}
          onClick={step < 4 ? handleNext : handleSubmit}
          className="flex-1 inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#20D65A] hover:bg-[#27E564] disabled:opacity-60 text-[#080A09] text-sm font-bold transition-colors"
        >
          {!currentUser
            ? 'Créer un compte pour continuer'
            : step < 4
              ? 'Continuer'
              : submitting
                ? 'Envoi en cours…'
                : 'Envoyer ma demande'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
