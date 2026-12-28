import { useState } from 'react'
import type { CommodityId, GameState } from '../../types/game'
import type { ActionResult } from '../../context/GameContext'
import {
  INTEREST_CAP,
  LOAN_FLOAT,
  stranded,
  debtTotal,
  downgrade,
  payDebt,
  quoteCargoSale,
  quoteDowngrade,
  quoteJob,
  quoteLoan,
  quotePayment,
  sellForDebt,
  takeLoan,
  workJob,
} from '../../services/hardshipService'
import { COMMODITIES, PLANET_MAP } from '../../data/gameData'
import { expansionOn, rulesNow } from '../../utils/expansion'
import { fmtMoney } from '../../utils/format'

type Change = (state: GameState) => { state: GameState; error?: string }

interface HardshipPanelProps {
  game: GameState
  applyRemedy: (change: Change, done: string) => ActionResult
}

interface Ask {
  key: string
  text: string
  confirm: string
  run: Change
  done: string
}

/** What is owed, what there is to pay it with, and each way of paying it, previewed before it is done. */
export default function HardshipPanel({ game, applyRemedy }: HardshipPanelProps) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const owed = debtTotal(game)
  const stuck = stranded(game) && (expansionOn || game.hardship !== undefined)
  if ((owed <= 0 && !stuck) || game.journey || game.pendingEncounter) return null

  // What is owed can be dealt with whatever the switch says.
  const loan = expansionOn || owed > 0 ? quoteLoan(game) : null
  const job = expansionOn || owed > 0 || stuck ? quoteJob(game) : null
  const sales = COMMODITIES.flatMap(({ id, name }) => {
    const quoted = quoteCargoSale(game, id as CommodityId, game.cargo[id])
    return quoted ? [{ name, quoted }] : []
  })
  const downgrades = (['cargo', 'engine'] as const)
    .map((part) => quoteDowngrade(game, part))
    .filter((d) => d.from > 0)

  const row = (key: string, label: string, detail: string, next: Omit<Ask, 'key'> | null) => (
    <li key={key} className="space-y-2 rounded-lg border border-indigo-400/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-white">{label}</p>
          <p className="text-xs text-slate-300">{detail}</p>
        </div>
        <button onClick={() => next && setAsk({ key, ...next })} disabled={!next} className="btn-sm btn-ghost">
          Preview
        </button>
      </div>
      {ask?.key === key && (
        <div role="alertdialog" aria-label={`Confirm: ${label}`} className="space-y-2 rounded-lg border border-amber-400/40 p-3">
          <p className="text-slate-200">{ask.text}</p>
          <div className="flex gap-2">
            <button
              onClick={() => {
                applyRemedy(ask.run, ask.done)
                setAsk(null)
              }}
              className="btn-sm btn-primary"
            >
              {ask.confirm}
            </button>
            <button onClick={() => setAsk(null)} className="btn-sm btn-ghost">
              Not now
            </button>
          </div>
        </div>
      )}
    </li>
  )

  return (
    <section className="card space-y-3 p-4 text-sm" aria-labelledby="hardship-title">
      <h3 id="hardship-title" className="font-bold text-white">
        {owed > 0 ? `You owe ${fmtMoney(owed)}` : 'You cannot pay the fare out of port'}
      </h3>
      <p className="num text-slate-300">You have {fmtMoney(game.credits)} in hand.</p>
      <ul className="space-y-2">
        {game.debts.map((debt) => {
          const pay = quotePayment(game, debt.id)!
          return row(
            debt.id,
            `${debt.lender}: ${fmtMoney(debt.owed)}`,
            debt.kind === 'loan'
              ? `Loan. Next instalment day ${debt.dueDay}. Paying early costs only what is owed today.${debt.missed ? ` Missed ${debt.missed}.` : ''}`
              : 'Unpaid bill. No interest.',
            pay.amount > 0
              ? {
                  text: `Pay ${fmtMoney(pay.amount)} now, leaving ${fmtMoney(debt.owed - pay.amount)} owed.`,
                  confirm: `Pay ${fmtMoney(pay.amount)}`,
                  run: (s) => payDebt(s, pay),
                  done: 'Payment made.',
                }
              : null,
          )
        })}
        {sales.map(({ name, quoted }) =>
          row(`sell-${quoted.commodityId}`, `Sell ${quoted.qty} ${name}`, `Fetches ${fmtMoney(quoted.proceeds)} on this market.`, {
            text: `${fmtMoney(quoted.toDebt)} goes to what you owe and ${fmtMoney(quoted.toYou)} to you. The sale cannot be undone. ${quoted.warnings.join(' ')}`,
            confirm: 'Sell it',
            run: (s) => sellForDebt(s, quoted),
            done: 'Cargo sold.',
          }),
        )}
        {downgrades.map((d) => {
          const effect =
            d.part === 'cargo'
              ? `Hold falls from ${d.before} to ${d.after} bays.`
              : `Fuel rises from ${d.before} to ${d.after} ${expansionOn ? 'units' : 'cr'} a light-year, on every route, and top speed falls.`
          return row(
            `down-${d.part}`,
            d.part === 'cargo' ? 'Downgrade the cargo hold' : 'Downgrade the engine',
            d.refusal ?? `${effect} The yard pays ${fmtMoney(d.value)}.`,
            d.refusal
              ? null
              : {
                  text: `${effect} ${fmtMoney(d.toDebt)} goes to what you owe and ${fmtMoney(d.toYou)} to you. Fitting it again costs full price.`,
                  confirm: 'Downgrade',
                  run: (s) => downgrade(s, d),
                  done: 'Downgraded.',
                },
          )
        })}
        {loan &&
          row('loan', `Borrow ${fmtMoney(loan.principal)}`, `${loan.rate * 100}% every ${loan.periodDays} days on what is owed.`, {
            text: `Pays ${fmtMoney(Math.min(owed, loan.principal - LOAN_FLOAT))} of your ${fmtMoney(owed)} bills now, from the loan alone, and leaves you ${fmtMoney(LOAN_FLOAT)} of it. Repay ${fmtMoney(loan.instalment)} plus interest every ${loan.periodDays} days from day ${loan.firstDue}: ${fmtMoney(loan.totalRepayable)} in all if on time. Interest never passes ${INTEREST_CAP * 100}% of what you borrow. A missed instalment stays owed.`,
            confirm: 'Take the loan',
            run: (s) => takeLoan(s, loan, rulesNow),
            done: 'Loan taken.',
          })}
        {job &&
          row(
            'job',
            `Company delivery to ${PLANET_MAP[job.destinationPlanetId].name}`,
            `${job.days} days. Company ship, cargo and fuel.${owed > 0 ? ` ${job.jobsLeft} ${job.jobsLeft === 1 ? 'job clears' : 'jobs clear'} your debt at this rate.` : ''}`,
            {
              text: `Wage ${fmtMoney(job.wage)}: ${owed > 0 ? `${fmtMoney(job.toDebt)} off your debt and ` : ''}${fmtMoney(job.toYou)} to you. Your ship, hold and accepted deliveries wait; their deadlines, premiums and loan dates move on by ${job.days} days. Markets keep changing.`,
              confirm: 'Fly the job',
              run: (s) => workJob(s, job, rulesNow),
              done: 'Delivery made.',
            },
          )}
      </ul>
    </section>
  )
}
