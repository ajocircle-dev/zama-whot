import CardView from "./CardView";

const c = (shape: number, n: number) => shape * 32 + n;

export default function Landing() {
  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Whot, with hands nobody can see</p>
          <h1>The Nigerian card game, where the hidden cards are actually hidden.</h1>
          <p className="lead">
            On a normal blockchain every card in your hand is public, so a card game cannot work. Here your hand is
            encrypted on chain. Only you can read it. The contract still checks every move.
          </p>
          <div className="cta-row">
            <a href="#/lobby" className="btn btn-primary btn-lg">
              Play against the bot
            </a>
            <a href="#how" className="btn btn-ghost btn-lg">
              How it stays hidden
            </a>
          </div>
          <p className="fine">Runs on Sepolia testnet. No real money.</p>
        </div>
        <div className="hero-cards" aria-hidden>
          <div className="fan fan-a">
            <CardView card={c(1, 7)} width={118} />
          </div>
          <div className="fan fan-b">
            <CardView card={c(6, 20)} width={118} />
          </div>
          <div className="fan fan-c">
            <CardView card={0} width={118} />
          </div>
        </div>
      </section>

      <section id="how" className="panel">
        <h2>What stays hidden, and what everyone sees</h2>
        <div className="two-col">
          <div className="col hidden">
            <h3>Hidden (encrypted)</h3>
            <ul>
              <li>Every card in your hand. Your opponent cannot read it. Neither can anyone else.</li>
              <li>The order of the market pile. It is shuffled with random bits that nobody ever sees.</li>
              <li>Which card in your hand you pick, until it is shown as a legal play.</li>
              <li>A card you try to play that does not match. It is never revealed, you just draw instead.</li>
            </ul>
          </div>
          <div className="col public">
            <h3>Public (on chain)</h3>
            <ul>
              <li>The top card and the shape called after a Whot 20.</li>
              <li>How many cards each player holds, like at a real table.</li>
              <li>Whose turn it is, and when someone goes to market.</li>
              <li>Each card the moment it is played, and the result of the game.</li>
            </ul>
          </div>
        </div>
        <p className="fine">
          Honest limit: observers can see that a play was legal or not (an illegal one is shown as a draw). They never
          see which card was behind it.
        </p>
      </section>

      <section className="panel">
        <h2>How a round works</h2>
        <ol className="steps">
          <li>
            <b>Shuffle.</b> The contract shuffles an encrypted deck using Zama&apos;s on-chain randomness. Nobody can
            see the order, and you can check that the deck is the standard 54 cards.
          </li>
          <li>
            <b>Deal.</b> You and your opponent get five encrypted cards. You decrypt only your own with one signature,
            no gas.
          </li>
          <li>
            <b>Play.</b> Pick a card. The contract compares it to the top card without opening it. A match goes on the
            pile. A mismatch counts as going to market.
          </li>
          <li>
            <b>Specials.</b> Pick Two, Hold On, Suspension, General Market and the Whot 20 wild all work.
          </li>
          <li>
            <b>Win.</b> Empty your hand first. If the market runs out, only the two hand totals are revealed, not the
            cards.
          </li>
        </ol>
      </section>

      <section className="panel rules">
        <h2>Quick rules</h2>
        <div className="rule-cards">
          <div>
            <CardView card={c(2, 2)} width={64} />
            <p>
              <b>Pick Two</b>
              <br />
              Opponent draws two. You go again.
            </p>
          </div>
          <div>
            <CardView card={c(3, 14)} width={64} />
            <p>
              <b>General Market</b>
              <br />
              Opponent draws one. You go again.
            </p>
          </div>
          <div>
            <CardView card={c(4, 1)} width={64} />
            <p>
              <b>Hold On / Suspension</b>
              <br />
              Cards 1 and 8: play again.
            </p>
          </div>
          <div>
            <CardView card={c(6, 20)} width={64} />
            <p>
              <b>Whot 20</b>
              <br />
              Wild. Call the next shape.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
