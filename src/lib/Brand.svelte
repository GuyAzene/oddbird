<a href="/" aria-label="Oddbird home">
  <img src="/mark.svg" alt="" width="47" height="44" />
  <span>Oddbird</span>
</a>

<style>
  a {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    color: var(--ink);
    text-decoration: none;
    font: 800 34px/1 var(--display);
    letter-spacing: -0.048em;
  }
  img {
    transition: transform 0.2s;
  }
  a:hover img {
    transform: rotate(-12deg);
  }
  @media (max-width: 640px) {
    a {
      font-size: 29px;
      gap: 4px;
    }
    img {
      width: 40px;
      height: 39px;
    }
  }
</style>
