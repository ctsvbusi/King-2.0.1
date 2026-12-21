import { useMemo, useState } from 'react';
import { Heart, Search, SlidersHorizontal } from 'lucide-react';
import type { ProjectItem } from '../../types';
import { EXPLORE_CATEGORIES, formatCompactNumber } from '../../utils/formatters';
import { ProjectCardPoster } from '../ProjectCardPoster';
import type { ProjectDetailTab } from '../ProjectDetailModal';
import { EmptyState } from '../states';

interface ExploreViewProps {
  projects: ProjectItem[];
  isLiked: (projectId: string) => boolean;
  getLikesCount: (project: ProjectItem) => number;
  onToggleLike: (projectId: string) => void;
  onOpenInHome: (project: ProjectItem) => void;
  onOpenDetail: (project: ProjectItem, tab?: ProjectDetailTab) => void;
  onOpenDemo: (project: ProjectItem) => void;
}

type SortOption = 'recent' | 'popular' | 'alpha';

export function ExploreView({
  projects,
  isLiked,
  getLikesCount,
  onToggleLike,
  onOpenInHome,
  onOpenDetail,
  onOpenDemo,
}: ExploreViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('Tout');
  const [sortBy, setSortBy] = useState<SortOption>('recent');
  const [onlyWithDemo, setOnlyWithDemo] = useState(false);

  const visibleCategories = useMemo(() => {
    const published = projects.filter((p) => p.isPublished);
    const cats = new Set<string>(published.map((p) => p.category));
    return EXPLORE_CATEGORIES.filter((c) => c === 'Tout' || cats.has(c));
  }, [projects]);

  const results = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (!p.isPublished) return false;
      if (activeCategory !== 'Tout' && p.category !== activeCategory) return false;
      if (onlyWithDemo && !p.hasDemo) return false;
      if (q) {
        const hay = `${p.title} ${p.subtitle} ${p.category} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'popular') {
      return [...list].sort((a, b) => getLikesCount(b) - getLikesCount(a));
    }
    if (sortBy === 'alpha') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title, 'fr'));
    }
    return [...list].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }, [projects, activeCategory, onlyWithDemo, searchQuery, sortBy, getLikesCount]);

  return (
    <div className="max-w-7xl mx-auto px-4 lg:px-8 py-5 pb-24 lg:pb-12 space-y-5 animate-ky-in">
      {/* Header — exact mockup #1 */}
      <div className="space-y-1">
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-white">Explorer</h1>
        <p className="text-sm text-[#9BA59F]">Découvrez nos créations numériques.</p>
      </div>

      {/* Search bar */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-2xl">
          <Search className="w-4 h-4 text-[#848E88] absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher un projet..."
            className="w-full rounded-2xl bg-[#141816] border border-[#242D28] pl-11 pr-12 py-3 text-sm text-white placeholder:text-[#78827C] focus:border-[#20D65A] outline-none transition-colors"
          />
          <button
            type="button"
            onClick={() => setOnlyWithDemo((v) => !v)}
            className={`absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
              onlyWithDemo
                ? 'bg-[#102917] text-[#20D65A] border border-[#20D65A]/50'
                : 'text-[#9BA59F] hover:text-white hover:bg-[#1E2622]'
            }`}
            title={onlyWithDemo ? 'Afficher tous les projets' : 'Filtrer par démo disponible'}
            aria-label="Filtrer par démo disponible"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive Filter Buttons & Sort */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
          {visibleCategories.map((cat) => {
            const active = activeCategory === cat;
            return (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`px-4 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors border ${
                  active
                    ? 'bg-[#20D65A] border-[#20D65A] text-[#080A09]'
                    : 'bg-[#141816] border-[#26302B] text-[#C8D3CC] hover:border-[#39473F] hover:text-white'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 shrink-0">
          <label className="text-xs text-[#9BA59F]" htmlFor="explore-sort">
            Trier par :
          </label>
          <select
            id="explore-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="bg-transparent text-xs font-medium text-white focus:outline-none cursor-pointer pr-1"
          >
            <option value="recent" className="bg-[#141816]">
              Plus récents
            </option>
            <option value="popular" className="bg-[#141816]">
              Plus aimés
            </option>
            <option value="alpha" className="bg-[#141816]">
              Nom A–Z
            </option>
          </select>
        </div>
      </div>

      {/* Grid — 2 columns on mobile (exact mockup #1), 3–4 columns on desktop */}
      {results.length === 0 ? (
        <EmptyState
          title="Aucun projet trouvé"
          description={
            projects.filter((p) => p.isPublished && !p.archived).length === 0
              ? 'Aucun projet n’est encore publié. Les projets ajoutés par l’administration apparaîtront ici.'
              : 'Essayez d’élargir votre recherche ou de réinitialiser les filtres.'
          }
          icon={<Search className="w-6 h-6" />}
          actionLabel={
            searchQuery || activeCategory !== 'Tout' || onlyWithDemo
              ? 'Réinitialiser les filtres'
              : undefined
          }
          onAction={() => {
            setSearchQuery('');
            setActiveCategory('Tout');
            setOnlyWithDemo(false);
          }}
        />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5">
          {results.map((project) => {
            const liked = isLiked(project.id);
            const likesCount = getLikesCount(project);
            return (
              <article
                key={project.id}
                onClick={() => onOpenInHome(project)}
                className="group rounded-2xl bg-[#141816] border border-[#222925] hover:border-[#20D65A]/50 overflow-hidden flex flex-col cursor-pointer transition-all"
              >
                <div className="relative aspect-[4/3.6] overflow-hidden bg-[#0A0E0C]">
                  <ProjectCardPoster project={project} />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#141816]/85 via-transparent to-transparent" />

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLike(project.id);
                    }}
                    className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/55 backdrop-blur-sm border border-white/10 flex items-center justify-center hover:border-[#20D65A] transition-colors"
                    aria-label={liked ? 'Retirer le like' : 'Aimer'}
                  >
                    <Heart
                      className={`w-3.5 h-3.5 ${liked ? 'fill-[#20D65A] text-[#20D65A]' : 'text-white'}`}
                    />
                  </button>

                  {project.hasDemo && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDemo(project);
                      }}
                      className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-full bg-[#102E1A]/95 border border-[#20D65A]/50 text-[10px] sm:text-[11px] font-medium text-[#7EF0A2] hover:bg-[#20D65A] hover:text-[#080A09] transition-colors"
                    >
                      Démo disponible
                    </button>
                  )}
                </div>

                <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2.5">
                  <div>
                    <h2 className="font-display font-semibold text-sm sm:text-base text-white truncate">
                      {project.title}
                    </h2>
                    <p className="text-[11px] sm:text-xs text-[#9BA59F] truncate mt-0.5">
                      {project.subtitle}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[#78827C] font-mono tabular-nums truncate">
                      {formatCompactNumber(likesCount)} likes
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDetail(project, 'description');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#1C2420] border border-[#2C3731] hover:border-[#20D65A] hover:text-[#20D65A] text-[11px] font-semibold text-white transition-colors shrink-0"
                    >
                      Détails
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
