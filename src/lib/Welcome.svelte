<div class="welcome">
  <h1>
    One copy is <span
      >enough.<svg viewBox="0 0 150 12" aria-hidden="true" preserveAspectRatio="none">
        <path fill="var(--gold)" d="M1 6Q56 -4 147 4L149 9Q82 5 31 11L35 8L3 12Z" />
      </svg></span
    >
  </h1>
  <p>
    Snap a photo of a crossword or arrowword. Share a private link and watch your friends’ letters
    appear as they type.
  </p>
  <!-- Two friends finishing BIRD and WING at the same crossing. -->
  <svg class="sketch" viewBox="0 0 296 160" aria-hidden="true">
    <g
      transform="rotate(-5 148 80)"
      fill="var(--white)"
      stroke="var(--ink)"
      stroke-width="2.6"
      stroke-linejoin="round"
      stroke-linecap="round"
    >
      <path
        d="M118 9L154 10V45L227 46V81H154L155 152H118V81H82V45H118Z"
        fill="var(--ink)"
        transform="translate(3 3)"
      />
      <path d="M118 9L154 10V45L227 46V81H154L155 152H118V81H82V45H118Z" />
      <path d="M118 116H155V152H118Z" fill="var(--mint)" />
      <path d="M190 46H227V81H190Z" fill="var(--coral)" />
      <path d="M118 45H154V81H118Z" stroke-width="2" />
      <g fill="none" stroke-width="3.8">
        <path d="M127 19L130 36L136 24L141 36L146 19" />
        <path d="M95 74V54C110 51 111 61 96 63C113 60 112 75 95 74" />
        <path d="M131 54H141M136 54V73M131 73H141" />
        <path d="M166 73L165 54C181 50 183 63 166 64M170 64L179 73" />
        <path d="M130 108V89L143 108V89" />
        <path class="write" pathLength="1" d="M202 73V54C220 52 222 75 202 73" />
        <path
          class="write last"
          pathLength="1"
          d="M144 127C138 119 125 126 130 139C133 147 146 144 145 134H138"
        />
      </g>
      <path
        d="M74 33L65 23M64 41L52 38M84 27L82 18M167 126L176 121M168 135L181 137"
        fill="none"
        stroke-width="3.5"
      />
    </g>
    <g stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round">
      <g transform="rotate(6 259 27)">
        <rect x="229" y="7" width="60" height="30" rx="10" fill="var(--coral)" />
        <text x="259" y="28">Noa</text>
        <path d="M214 47L239 38L235 48L243 55L236 62L228 54L220 60Z" fill="var(--coral)" />
      </g>
      <g transform="rotate(-7 66 133)">
        <rect x="37" y="114" width="51" height="30" rx="10" fill="var(--mint)" />
        <text x="62" y="135">Eli</text>
        <path d="M123 130L96 120L99 131L89 137L95 145L105 138L112 146Z" fill="var(--mint)" />
      </g>
    </g>
  </svg>
</div>

<style>
  .welcome {
    max-width: 480px;
    margin-inline: auto;
    padding-top: clamp(12px, 2svh, 30px);
    display: grid;
    grid-template-columns: 1fr 42%;
    align-items: center;
    gap: 10px 4px;
  }
  h1 {
    font-size: clamp(29px, min(8.8vw, 4.3svh), 42px);
    line-height: 1.02;
    text-wrap: balance;
  }
  span {
    position: relative;
  }
  span svg {
    position: absolute;
    width: 104%;
    height: 0.22em;
    left: -2%;
    bottom: -0.04em;
    z-index: -1;
  }
  p {
    grid-column: 1 / -1;
    font-size: clamp(15px, min(4.2vw, 2svh), 18px);
    font-weight: 500;
    line-height: 1.36;
    text-wrap: balance;
  }
  .sketch {
    width: 100%;
    grid-column: 2;
    grid-row: 1;
  }
  text {
    font: 800 18px var(--display);
    text-anchor: middle;
    stroke: none;
    fill: var(--ink);
  }
  @media (max-width: 699px) {
    .sketch {
      max-height: 10.5svh;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .write {
      stroke-dasharray: 1;
      animation: write 0.36s ease-out 0.45s backwards;
    }
    .last {
      animation-delay: 1s;
    }
    @keyframes write {
      from {
        stroke-dashoffset: 1;
      }
      to {
        stroke-dashoffset: 0;
      }
    }
  }
  @media (min-width: 700px) {
    .welcome {
      max-width: 924px;
      grid-template-columns: 1fr 30%;
      gap: 16px 4%;
      padding-top: clamp(20px, 5svh, 58px);
      align-content: center;
    }
    .sketch {
      grid-row: 1 / 3;
    }
    h1 {
      font-size: clamp(36px, 4.1vw, 56px);
      align-self: end;
    }
    p {
      grid-column: 1;
      align-self: start;
      font-size: clamp(17px, 1.65vw, 21px);
    }
  }
</style>
