import type { InducementDef } from '../rules/sevens'
import type { Roster } from '../rules/types'
import { gp } from '../logic/format'
import { Sheet } from './ui'

/** Rule text of one inducement, opened by tapping its name (pre-game step 4, 📖 Rules tab). */
export function InducementSheet({ inducement: i, roster, onClose }: { inducement: InducementDef | undefined; roster?: Roster; onClose: () => void }) {
  return (
    <Sheet open={!!i} onClose={onClose} title={i?.name ?? ''}>
      {i && (
        <div className="space-y-3 text-sm">
          <div className="text-white/60">
            0-{i.max} · {gp(i.cost(roster))} each · Petty Cash only
          </div>
          {i.note && (
            <div className="rounded-xl bg-gold/10 px-3 py-2 text-gold">
              <span className="font-semibold">Verfassung:</span> {i.note}
            </div>
          )}
          <ul className="list-disc space-y-1.5 pl-5 text-white/80">
            {i.text.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  )
}
