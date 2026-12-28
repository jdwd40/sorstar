/**
 * The cab around the windscreen: two slim pillars that lean in at the foot, a
 * header rail and the top of the instrument hood. Decoration, laid over the
 * picture and kept to its edges, so it hides neither lane nor lorry.
 */
export default function CabFrame() {
  return (
    <div aria-hidden="true" className="cab-frame">
      <span className="cab-pillar cab-pillar-left" />
      <span className="cab-pillar cab-pillar-right" />
      <span className="cab-hood" />
    </div>
  )
}
