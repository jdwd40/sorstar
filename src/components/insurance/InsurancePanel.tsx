import { useState } from 'react'
import type { GameState } from '../../types/game'
import type { Cover, Policy } from '../../types/incident'
import type { ActionResult } from '../../context/GameContext'
import {
  EXCLUSIONS,
  INSURERS,
  LAPSE_RULE,
  PERIOD_DAYS,
  claimSummary,
  policyInForce,
  premiumOwed,
  quote,
  type Quote,
} from '../../services/insuranceService'
import { expansionOn } from '../../utils/expansion'
import { fmtMoney } from '../../utils/format'

interface InsurancePanelProps {
  game: GameState
  buyInsurance: (confirmed: Quote) => ActionResult
  cancelInsurance: () => ActionResult
}

const COVER_NAME: Record<Cover, string> = { 'third-party': 'Third party', comprehensive: 'Comprehensive' }
const INSURER_NAME = (id: string): string => INSURERS.find((i) => i.id === id)?.name ?? id

function Held({ policy, owed, cancel }: { policy: Policy; owed: number | null; cancel: () => void }) {
  const { terms } = policy
  return (
    <div className="space-y-2 rounded-lg bg-slate-900/40 px-3 py-2 text-sm text-slate-300">
      <p>
        <span className="font-semibold text-white">
          {INSURER_NAME(policy.insurerId)}: {COVER_NAME[policy.cover]}
          {policy.cargo ? ' with cargo' : ''}
        </span>
        . Excess {fmtMoney(terms.excess)}.
      </p>
      <p>
        {owed !== null
          ? `A premium of ${fmtMoney(owed)} is due. It is taken as soon as you have the money. Still unpaid when you leave port, the cover lapses.`
          : policy.renews
            ? `Next payment on day ${policy.paidThrough}, about ${fmtMoney(policy.premium)}.`
            : `Cover ends on day ${policy.paidThrough}. Nothing more is due.`}
      </p>
      {policy.renews && (
        <button onClick={cancel} className="btn-sm btn-ghost">
          Cancel renewal
        </button>
      )}
    </div>
  )
}

/** Compare, confirm, cancel and read what was paid. Bought in port; shown for as long as there is a policy or a claim. */
export default function InsurancePanel({ game, buyInsurance, cancelInsurance }: InsurancePanelProps) {
  const [cargo, setCargo] = useState(false)
  const [asked, setAsked] = useState<Quote | null>(null)
  const held = policyInForce(game)
  const claims = game.insurance?.claims ?? []
  if (!expansionOn && !held && claims.length === 0) return null

  const offers = INSURERS.flatMap((insurer) =>
    (['third-party', 'comprehensive'] as const).map((cover) => ({ insurer, offer: quote(game, insurer.id, cover, cargo)! })),
  )

  return (
    <section className="card space-y-3 p-4" aria-labelledby="insurance-title">
      <h3 id="insurance-title" className="font-bold text-white">
        Insurance
      </h3>
      {held ? (
        <Held policy={held} owed={premiumOwed(game)?.premium ?? null} cancel={() => cancelInsurance()} />
      ) : (
        <p className="text-sm text-slate-300">
          You are uninsured. You would pay all recovery, repair and third-party bills yourself. The autopilot never
          crashes, so you can trade without a policy.
        </p>
      )}

      {expansionOn && (
        <>
          <label className="flex min-h-11 items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={cargo}
              onChange={(e) => {
                setCargo(e.target.checked)
                setAsked(null)
              }}
            />
            Add cargo cover
          </label>
          <ul className="grid gap-2 sm:grid-cols-2">
            {offers.map(({ insurer, offer }) => (
              <li key={`${insurer.id}-${offer.cover}`} className="min-w-0 space-y-1 break-words rounded-lg border border-indigo-400/20 p-3 text-xs text-slate-300 max-[19.9em]:p-[8px]">
                <p className="text-sm font-semibold text-white">
                  {insurer.name}: {COVER_NAME[offer.cover]}
                </p>
                <p>{insurer.blurb}</p>
                <dl className="num grid grid-cols-2 gap-x-2 max-[19.9em]:grid-cols-1">
                  <dt>Every {PERIOD_DAYS} days</dt>
                  <dd className="text-right text-white">{fmtMoney(offer.premium)}</dd>
                  <dt>Excess</dt>
                  <dd className="text-right">{fmtMoney(offer.terms.excess)}</dd>
                  <dt>Other truck, up to</dt>
                  <dd className="text-right">{fmtMoney(offer.terms.thirdPartyLimit)}</dd>
                  <dt>Your truck, up to</dt>
                  <dd className="text-right">{offer.terms.hullLimit ? fmtMoney(offer.terms.hullLimit) : 'Not covered'}</dd>
                  <dt>Cargo, up to</dt>
                  <dd className="text-right">{offer.terms.cargoLimit ? fmtMoney(offer.terms.cargoLimit) : 'Not covered'}</dd>
                </dl>
                {(offer.noClaims > 0 || offer.recentFaults > 0) && (
                  <p>
                    {offer.noClaims > 0 && `No-claims discount ${offer.noClaims * 10}%. `}
                    {offer.recentFaults > 0 && 'Includes a loading for an at-fault claim.'}
                  </p>
                )}
                <button onClick={() => setAsked(offer)} disabled={!!game.journey} className="btn-sm btn-primary">
                  Choose
                </button>
              </li>
            ))}
          </ul>
          {asked && (
            <div role="alertdialog" aria-label="Confirm insurance" className="space-y-2 rounded-lg border border-amber-400/40 p-3 text-sm text-slate-200">
              <p>
                {INSURER_NAME(asked.insurerId)}, {COVER_NAME[asked.cover]}
                {asked.cargo ? ' with cargo' : ''}: {fmtMoney(asked.premium)} now, then every {PERIOD_DAYS} days. The
                price is worked out again at each renewal.
              </p>
              <p className="text-xs text-slate-300">{LAPSE_RULE}</p>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    buyInsurance(asked)
                    setAsked(null)
                  }}
                  className="btn-sm btn-primary"
                >
                  Confirm · {fmtMoney(asked.premium)}
                </button>
                <button onClick={() => setAsked(null)} className="btn-sm btn-ghost">
                  Not now
                </button>
              </div>
            </div>
          )}
          <details className="text-xs text-slate-400">
            <summary className="min-h-11 cursor-pointer py-3">What is not covered</summary>
            <ul className="list-disc space-y-1 pl-4">
              {EXCLUSIONS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        </>
      )}

      {claims.length > 0 && (
        <div className="space-y-1 text-xs text-slate-300">
          <h4 className="text-sm font-semibold text-white">Claims</h4>
          {[...claims].reverse().map((claim) => (
            <p key={claim.id} className="num">
              Day {claim.day}. {claimSummary(claim)}
              {claim.reimbursement > 0 && ` Cargo paid back ${fmtMoney(claim.reimbursement)}.`}
              {held?.renews && ` Next renewal day ${held.paidThrough}.`}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
