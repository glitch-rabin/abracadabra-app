export const SKY_HOURS = [
  "night", "night", "night", "night", "night",
  "dawn", "dawn", "dawn", "dawn",
  "day", "day", "day", "day", "day", "day", "day", "day",
  "dawn", "dawn", "dawn", "dawn",
  "night", "night", "night",
];

export const skyPhaseAt = (date = new Date()) => SKY_HOURS[date.getHours()];

export const skyFile = (phase, light) => (phase === "day" ? (light ? "sand" : "kyoto") : phase === "dawn" ? "dawn" : "night");

/** Calls apply() each time the phase changes, at the hour it changes. Gives a stop function. */
export function watchSky(apply) {
  let timer = 0;
  const next = () => {
    const now = new Date();
    let at = new Date(now);
    at.setMinutes(0, 0, 0);
    do at = new Date(at.getTime() + 3_600_000);
    while (SKY_HOURS[at.getHours()] === skyPhaseAt(now) && at - now < 86_400_000);
    timer = setTimeout(() => {
      apply();
      next();
    }, at - now + 1000);
  };
  next();
  return () => clearTimeout(timer);
}
