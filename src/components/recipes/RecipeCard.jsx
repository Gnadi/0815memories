import { GitFork, ChefHat, MoreVertical, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import EncryptedImage from '../media/EncryptedImage'
import { cardLinkProps, CARD_FOCUS_RING } from '../../utils/cardLink'

export default function RecipeCard({ recipe, onClick, onDelete }) {
  const { t } = useTranslation('recipes')
  const [showMenu, setShowMenu] = useState(false)

  return (
    <div
      className={`bg-warm-white rounded-2xl shadow-sm overflow-hidden cursor-pointer hover:shadow-md transition-shadow ${CARD_FOCUS_RING}`}
      {...cardLinkProps(onClick, recipe.title)}
    >
      {/* Hero image */}
      {recipe.image ? (
        <div className="h-40 w-full overflow-hidden">
          <EncryptedImage
            src={recipe.image}
            alt={recipe.title}
            className="w-full h-full object-cover"
          />
        </div>
      ) : (
        <div className="h-40 w-full bg-gradient-to-br from-amber-50 to-orange-100 flex items-center justify-center">
          <ChefHat className="w-12 h-12 text-kaydo/30" />
        </div>
      )}

      <div className="p-4">
        {/* Top row: year pill + menu */}
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold bg-kaydo/10 text-kaydo rounded-full px-2.5 py-0.5">
            {recipe.year}
          </span>
          {/* Its only item is delete, so a card without onDelete has no menu. */}
          {onDelete && <div className="relative">
            <button
              aria-label={t('common:a11y.moreOptions')} aria-haspopup="menu" aria-expanded={showMenu}
              onClick={(e) => {
                e.stopPropagation()
                setShowMenu((v) => !v)
              }}
              className="p-1 rounded-lg hover:bg-cream-dark text-bark-muted transition-colors"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {showMenu && (
              <div className="absolute right-0 top-8 z-10 bg-white rounded-xl shadow-lg border border-cream-dark min-w-[120px] overflow-hidden">
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowMenu(false)
                    onDelete?.()
                  }}
                  className="flex items-center gap-2 w-full px-3 py-2.5 text-sm text-red-600 hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  {t('common:buttons.delete')}
                </button>
              </div>
            )}
          </div>}
        </div>

        {/* Title */}
        <h3 className="text-lg font-bold text-bark leading-tight">{recipe.title}</h3>

        {/* Author */}
        <p className="text-sm text-bark-muted mt-0.5">{t('card.by', { author: recipe.author })}</p>

        {/* Description */}
        {recipe.description && (
          <p className="text-sm text-bark-muted mt-2 line-clamp-2">{recipe.description}</p>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between mt-3 pt-3 border-t border-cream-dark">
          <div className="flex items-center gap-1.5 text-xs text-bark-muted">
            <GitFork className="w-3.5 h-3.5" />
            <span>{t('card.forks', { count: recipe.forkCount ?? 0 })}</span>
          </div>
          <span className="text-sm font-semibold text-kaydo">{t('card.viewJourney')}</span>
        </div>
      </div>
    </div>
  )
}
