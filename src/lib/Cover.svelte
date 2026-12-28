<script lang="ts">
  let { index }: { index: number } = $props();
  // The reader glances over the page at the visitor's pointer.
  function glance(eyes: SVGPathElement) {
    if (!matchMedia("(hover:hover) and (prefers-reduced-motion:no-preference)").matches) return;
    const look = (event: PointerEvent) => {
      const bounds = eyes.ownerSVGElement?.getBoundingClientRect();
      if (!bounds) return;
      const x = (event.clientX - bounds.left) / bounds.width - 0.48;
      const y = (event.clientY - bounds.top) / bounds.height - 0.35;
      const distance = Math.max(0.24, Math.hypot(x, y));
      eyes.style.translate = (x * 9) / distance + "px " + ((y * 8) / distance - 8) + "px";
    };
    window.addEventListener("pointermove", look);
    return () => window.removeEventListener("pointermove", look);
  }
</script>

<!-- Three two-ink cuts of the same bird. The paper colour comes from the button. -->
<svg
  viewBox="0 0 320 245"
  aria-hidden="true"
  fill="var(--ink)"
  stroke="var(--ink)"
  stroke-width="3"
  stroke-linejoin="round"
  stroke-linecap="round"
>
  {#if index === 0}
    <!-- Too much pencil, too little bird. -->
    <path d="M54 223q32-6 79-2l-22 2q26 1 42 4l-101-1zM155 226l55-4-14 4z" stroke="none" />
    <path d="M39 100Q18 96 14 102M43 110l-17 3M221 204l14 8m-6-20 19 4" fill="none" />
    <g class="walk">
      <path
        d="M123 180l-13 33 24 1-34 4 10-5-17-2m77-24 22 21 18-24-18 24 11-27m-11 27-3 6"
        fill="none"
        stroke-width="5"
      />
      <path
        d="M81 122C83 80 119 51 174 65L153 48Q165 44 185 63L181 47Q196 49 195 69 223 81 219 125C219 186 175 206 124 194Q78 187 72 159L34 144Q29 137 65 141L51 123Q48 114 81 122Z"
      />
      <path d="M215 92l36 9-35 12Z" fill="var(--gold)" />
      <g class="eyes" fill="var(--white)" stroke-width="2.5">
        <path d="M176 90C175 57 201 49 205 81S175 129 176 90" />
        <path d="M148 93C147 57 179 55 179 89S149 128 148 93" />
        <path
          d="M177 85c-1-11-12-10-11 1s11 10 11-1M202 80c0-11-10-11-10 1s11 10 10-1"
          fill="var(--ink)"
          stroke="none"
        />
      </g>
      <g transform="translate(0 18) rotate(-21 161 125)">
        <path d="M31 107Q17 107 17 123T30 143L260 141 304 124 258 106Z" fill="var(--coral)" />
        <path d="M254 105l50 19-46 18-20-22Z" fill="var(--white)" />
        <path d="M280 115l22 9-22 9q-7-8 0-18Z" />
        <path d="M44 107l209-2q-12 9 3 13-15 7 1 10-13 6 1 14l-212 1Z" fill="var(--mint)" />
        <path d="M48 118l205-1M46 130l209-2" stroke-width="2" />
        <path d="M39 106h24v38H39Q36 124 39 106" fill="var(--white)" />
        <path d="M45 107q-3 17 0 36M55 108v35M59 108v35" fill="none" stroke-width="1.8" />
        <path d="M74 112h37m6 0h8" fill="none" stroke="var(--white)" stroke-width="2" />
      </g>
      <path
        d="M118 153Q97 147 105 131C112 117 142 106 163 111Q190 117 167 129Q191 129 170 143Q185 148 164 154Q150 179 118 153Z"
      />
      <path
        d="M111 154q13 13 34 8m-19-28 6-5m2 9 6-5m3 7 7-7M180 169l4-6m3 10 4-8"
        stroke="var(--white)"
        stroke-width="2.5"
        fill="none"
      />
    </g>
    <path d="M258 37l11-15m-4 22 21-5m-37-7 1-10" fill="none" stroke-width="4" />
  {:else if index === 1}
    <!-- Reading the paper from the other side. -->
    <path d="M59 222q55-6 106-3l62 1-19 3q53-1 66 2l-124 3z" stroke="none" />
    <path
      d="M129 189l-6 28-18 2m18-2-14-5m71-18 4 23 16-4m-16 4 20 2"
      stroke-width="5"
      fill="none"
    />
    <path d="M240 163l43-39q7-4-2 18l17-7q11-3-12 20l14 1q-17 21-58 25Z" />
    <g class="peek">
      <path
        d="M84 180C56 143 94 90 108 63Q121 39 148 34L134 22Q151 22 159 31Q154 3 172 31L187 16L182 35C227 40 238 93 249 131S235 206 186 206Z"
      />
      <path
        d="M227 93l9 9m-14-2 9 9m-13-2 6 6"
        fill="none"
        stroke="var(--white)"
        stroke-width="2"
      />
      <g fill="var(--white)" stroke-width="4">
        <path d="M90 87C90 42 149 40 151 83S90 130 90 87Z" />
        <path d="M156 83C158 37 222 38 220 84S157 126 156 83" />
      </g>
      <g stroke-width="2" fill="none" stroke="var(--white)">
        <path d="M85 88C82 37 153 34 155 84M154 69Q184 15 222 64L234 59" />
      </g>
      <path
        class="gaze"
        {@attach glance}
        d="M123 94c0-19 14-21 14-1s-13 18-14 1m47-3c-1-20 14-21 14-2s-13 20-14 2"
      />
      <path d="M132 110l21-11 16 13-20 13Z" fill="var(--gold)" />
      <path d="M67 57 46 46m29 2-8-16m-2 35-10-1" stroke-width="4" fill="none" />
    </g>
    <g class="paper">
      <path d="M40 96 137 122Q173 108 250 98L266 198 148 218 57 192Z" fill="var(--white)" />
      <path
        d="M137 122 148 218M36 106l13 84 8 2m195-82 6-3 15 86-7 3M51 116l77 20m31-3 81-18m-78 25 77-16"
        fill="none"
      />
      <path
        d="M161 148 240 132 247 189 168 202ZM181 144l6 54m14-58 6 55m14-58 6 54m-64-29 78-15m-76 29 78-15m-76 29 77-15"
        stroke-width="2"
        fill="none"
      />
      <path
        d="M162 148l19-4 2 14-20 4zm42 6 19-4 1 13-19 4zm-19 18 19-4 2 14-19 4zm41 5 19-2 2 14-19 3z"
        stroke-width="1"
      />
      <path d="M61 133l29 6 4 28-29-8Z" />
      <path
        d="M100 142l29 7m-28 2 28 7m-27 3 28 7m-63 1 64 16m-64-7 64 17m-64-8 43 11"
        fill="none"
        stroke-width="3"
      />
      <path
        d="M48 136Q19 134 38 154q-7 8 14 19 23 12 17-1 14 1 5-13 14-2-26-23m208-3q38 8 13 32-20 17-17 4-15 7-10-6-18 1-2-14Z"
      />
      <path
        d="M42 149l18 10m-22-2 18 10m192-14 16-9m-11 17 16-9"
        stroke="var(--white)"
        stroke-width="2.2"
      />
    </g>
  {:else}
    <!-- Riding a bent arrow. -->
    <path
      d="M12 173q16 0 38-6m-14 16 28-7m185-131 20-17m-12 26 23-4M67 213l13-3"
      fill="none"
      stroke-width="4"
    />
    <g class="ride">
      <path
        d="M41 192C117 183 208 165 246 118L219 103 302 75 278 158 264 136Q220 206 54 220Z"
        fill="var(--white)"
        stroke-width="4"
      />
      <path d="M60 211Q207 197 261 126M245 104l43-19" fill="none" stroke-width="2" />
      <path d="M156 144l-28 32 22 1m31-54 29 26 18-6" stroke-width="6" fill="none" />
      <path
        d="M194 79Q141 49 115 92L72 88q-9 3 21 15l-18 4 25 8C89 202 299 139 223 53Q194 19 138 53L115 40 125 57Q95 60 96 66L125 69Z"
      />
      <path d="M209 74l51-10-31 27Z" fill="var(--gold)" />
      <path d="M120 82Q177 58 203 110L176 122 154 100Z" />
      <path d="M125 82C83 21 57 52 22 46L41 57 25 67C68 77 60 37 118 95Z" fill="var(--coral)" />
      <path d="M120 75q23 39 78 29l-6 12q-40 10-72-18Z" fill="var(--coral)" />
      <path d="M158 121q-30 34-79 20-22-8-8-16-15-6 4-11-12-12 20-9 24-9 53 8Z" />
      <path
        d="M74 115l22 2m-19 10 15 1m19-5 5-2m-3 8 7-3m12 19 8-2"
        fill="none"
        stroke="var(--white)"
        stroke-width="2.5"
      />
      <g class="eyes" fill="var(--white)">
        <path d="M187 65C178 29 205 20 218 52S199 101 187 65" />
        <path d="M162 73C148 37 179 22 192 57S175 106 162 73" />
        <path d="M178 58q-3-12 4-9c9 6 5 18-4 9m25-9q-5-11 5-9c8 8 3 18-5 9" fill="var(--ink)" />
      </g>
    </g>
    <path d="M34 118h19m-34 14h31m204 61 9-4 1-11 5 8 9-1-7 7 3 9-8-4-6 6 1-8Z" fill="none" />
  {/if}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    overflow: visible;
  }
  .gaze {
    transition: translate 0.1s ease-out;
  }
  .walk,
  .ride,
  .paper,
  .peek {
    transform-box: fill-box;
    transform-origin: center;
    transition: transform 0.28s cubic-bezier(0.3, 0.1, 0.25, 1.6);
  }
  :global(button:is(:hover, :focus-visible)) .walk {
    transform: translate(4px, -6px) rotate(5deg);
  }
  :global(button:is(:hover, :focus-visible)) .peek {
    transform: translateY(-9px) rotate(-6deg);
  }
  :global(button:is(:hover, :focus-visible)) .paper {
    transform: translateY(7px) rotate(3deg);
  }
  :global(button:is(:hover, :focus-visible)) .ride {
    transform: translate(5px, -5px) rotate(-6deg);
  }
</style>
