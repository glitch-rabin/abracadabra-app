// What an order will cost about, worked out from the prices its source lists for the model.
//
// A source that publishes its prices sends them along with a model, for each way the model is made
// (server/studio-kie-prices.mjs): a list of options, each one price with what must be set for it to count.
// This file picks the options that fit what is set in the box. The server and the page both use it, so the
// price shown next to Make is the price the job is stamped with.
//
// An option: { credits, unit: what the credits are for ("second", "image", "video", "1000 characters"...),
//              when: { setting: [the choices it counts for] }, seconds: the length it counts for,
//              video: it counts with (true) or without (false) a video in the box,
//              extra: "each" (on top, for each picture you add; `free`: how many of them cost nothing)
//                  or "more" (on top, when what it names is switched on) }
// A list:    { options, unsure: [settings that are not sent until you set them: the service decides then] }
//
// A price:   { per: "", low, high }       the whole order: about `low` credits, or `low` to `high` where what is
//                                          set does not say which of the listed prices applies
//            { per: "second" | "picture" | "megapixel" | "characters" | "minute", low, high }
//                                          the price of one of those: how many there will be is not known here
//            A range also says which settings would settle it, where it is settings: `open`, their names.
//            { per: "use" }                charged by what it takes: no price before it is made
//            { per: "none" }               nothing is listed for this, as it is set
//            { per: "away", at }           no list here: the prices are on the service's own page
//            null                          its source lists no prices

const FLAT = new Set(["video", "request", "generation", "upscale", "2 images"]); // the price of the whole order
const BY_USE = new Set(["million tokens", "1m tokens"]);
// The setting that says how many pictures an order makes, by the name its source has for it.
const HOW_MANY = "num_images";

export function priceOf(list, { settings = [], picked = {}, seconds = 0, given = [], chars = 0 } = {}) {
  if (!list) return null;
  const unsure = new Set(list.unsure || []);
  /**
   * What a setting is set to: what you picked, else where it starts. "": not known, because nothing is sent
   * and the service decides, or because the choice is the model's own "auto" and the model decides.
   */
  const valueOf = (id) => {
    const setting = settings.find((one) => one.id === id);
    if (!setting) return "";
    const value = picked[id] !== undefined && setting.choices.some((choice) => choice.id === picked[id]) ? picked[id] : unsure.has(id) ? "" : setting.start;
    return /^auto$/i.test(value) ? "" : value;
  };
  const hasVideo = given.some((thing) => thing.kind === "video");
  const fits = (option) =>
    Object.entries(option.when || {}).every(([id, allowed]) => valueOf(id) === "" || allowed.includes(valueOf(id))) && (option.seconds === undefined || !seconds || option.seconds === seconds) && (option.video === undefined || option.video === hasVideo);
  /** Everything an option hangs on is known: it counts for sure, not only maybe. */
  const sure = (option) => Object.keys(option.when || {}).every((id) => valueOf(id) !== "");

  const many = settings.find((one) => one.id === HOW_MANY);
  const count = many ? Number(valueOf(HOW_MANY)) : 1; // not a number: how many is left to the model
  /** What an option comes to for this order: { per: "" } for the whole order, else the price of one. */
  const cost = (option) => {
    const unit = String(option.unit).toLowerCase();
    if (BY_USE.has(unit)) return { per: "use" };
    if (FLAT.has(unit)) return { per: "", credits: option.credits };
    if (unit === "second") return seconds ? { per: "", credits: option.credits * seconds } : { per: "second", credits: option.credits };
    if (unit === "image") return count > 0 ? { per: "", credits: option.credits * count } : { per: "picture", credits: option.credits };
    if (unit === "1000 characters") return chars > 0 ? { per: "", credits: (option.credits * chars) / 1000 } : { per: "characters", credits: option.credits };
    if (unit === "megapixel" || unit === "minute") return { per: unit, credits: option.credits };
    return { per: "none" }; // charged for something this does not know
  };

  const fitting = list.options.filter((option) => !option.extra && fits(option));
  const base = fitting.map(cost);
  if (!base.length) return { per: "none" };
  const per = base[0].per;
  // Options that are charged for different things cannot be put side by side: no price is named then.
  if (base.some((one) => one.per !== per)) return { per: base.some((one) => one.per === "use") ? "use" : "none" };
  if (per === "use" || per === "none") return { per };
  let low = Math.min(...base.map((one) => one.credits));
  let high = Math.max(...base.map((one) => one.credits));
  if (per === "") {
    // On top: what is charged for each picture you add, and add-ons that are switched on.
    const pictures = given.filter((thing) => thing.kind === "picture").length;
    const each = list.options.filter((option) => option.extra === "each" && fits(option)).map((option) => option.credits * Math.max(0, pictures - (option.free || 0)));
    if (each.length) {
      low += Math.min(...each);
      high += Math.max(...each);
    }
    const more = list.options.filter((option) => option.extra === "more" && fits(option)).map((option) => ({ ...cost(option), sure: sure(option) })).filter((one) => one.per === "");
    if (more.length) {
      low += more.every((one) => one.sure) ? Math.min(...more.map((one) => one.credits)) : 0;
      high += Math.max(...more.map((one) => one.credits));
    }
  }
  if (low === high) return { per, low, high };
  // A range: the settings that would settle it, by name. They pick between the prices and are not set yet.
  const open = settings.filter((setting) => valueOf(setting.id) === "" && fitting.some((option) => option.when?.[setting.id])).map((setting) => setting.name);
  return open.length ? { per, low, high, open } : { per, low, high };
}

const digits = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** The credits of a whole order, in a few digits: whole from twenty on, one place after the point from one on, two below. */
const credits = (n) => digits(n >= 19.95 ? Math.round(n) : n >= 0.995 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100);
/** The credits of one second or one picture, as they are listed: "20.4", "0.8". */
const listed = (n) => digits(n >= 0.995 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100);
// In dollars, to the cent: a half cent is rounded up ("$0.05" for 4.5 cents), whatever the computer makes of it.
const dollars = (n, usd) => (n * usd >= 0.01 ? `$${(Math.round(n * usd * 100 + 1e-6) / 100).toFixed(2)}` : "under 1 cent");
const span = (low, high, one) => (one(low) === one(high) ? one(low) : `${one(low)} to ${one(high)}`);
const counted = (text) => (text === "1" ? "1 credit" : `${text} credits`);

const isCost = (n) => Number.isFinite(n) && n >= 0;

const OF_ONE = {
  second: { words: "a second", more: "How long it gets decides the price." },
  picture: { words: "a picture", more: "How many pictures it makes decides the price." },
  megapixel: { words: "a megapixel", more: "How large the picture gets decides the price. A picture of 1,000 by 1,000 dots is one megapixel." },
  characters: { words: "for 1,000 characters", more: "Type the words to see the price." },
  minute: { words: "a minute", more: "How long it is decides the price." },
};

/**
 * A price in words: `text` is the short line next to Make, `money` the same in dollars, `more` what else is
 * worth knowing. `usd`: what one credit is worth in dollars, as the source lists it.
 */
export function priceWords(price, usd) {
  if (!price) return { text: "", money: "", more: "" };
  const unknown = { text: "Price not known", money: "", more: "" };
  if (typeof price !== "object") return unknown;
  if (price.per === "away") return { text: `Prices: ${price.at}`, money: "", more: "What it cost shows once it is made." };
  if (price.per === "none") return { text: "No price listed", money: "", more: "Kie's price list has no line for this, as it is set. What it cost shows once it is made." };
  if (price.per === "use") return { text: "Priced by use", money: "", more: "Kie charges this model by what it takes, so there is no price before it is made. What it cost shows once it is made." };
  // It can come from a file or a service that was damaged: what makes no sense is said to be not known.
  const { per } = price;
  const known = [price.low, price.high].filter(isCost);
  if (!known.length || (per != null && per !== "" && !(typeof per === "string" && Object.hasOwn(OF_ONE, per)))) return unknown;
  const low = Math.min(...known);
  const high = Math.max(...known);
  const money = usd > 0 ? span(low, high, (n) => dollars(n, usd)) : "";
  // Why it is a range: a setting that picks the price is not set, or Kie's prices hang on something the box does not set.
  const names = Array.isArray(price.open) ? price.open.filter((name) => typeof name === "string" && name) : [];
  const range = names.length ? `Set ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} to see one price.` : "Kie has more than one price for this model, and nothing that is set here says which one applies.";
  if (per) {
    const one = OF_ONE[per];
    // The dollars stand right after the credits, so "a second" is said once: "20.4 credits a second", "$0.10".
    // The dollars of one minute of sound are a fraction of a cent, and say nothing.
    return { text: `${counted(span(low, high, listed))} ${one.words}`, money: per === "minute" ? "" : money, more: listed(low) !== listed(high) ? `${one.more} ${range}` : one.more };
  }
  if (high === 0) return { text: "No charge", money: "", more: "Kie lists this at 0 credits." };
  if (credits(low) !== credits(high)) return { text: `${credits(low)} to ${credits(high)} credits`, money, more: range };
  if (credits(low) === "0") return { text: "Under 0.01 credits", money, more: "" };
  return { text: `About ${counted(credits(low))}`, money, more: "" };
}

/**
 * What a made thing cost, in words: what its source charged in the end (`credits`), or else what the price
 * list said before it was made (`estimate`: { low, high }). `charged` says which of the two it is. Nothing
 * known: no words.
 */
export function spentWords({ credits: charged = null, estimate = null } = {}, usd = 0) {
  if (isCost(charged)) return charged > 0 ? { text: `Cost ${counted(listed(charged))}`, money: usd > 0 ? dollars(charged, usd) : "", charged: true } : { text: "No charge", money: "", charged: true };
  if (!isCost(estimate?.low) && !isCost(estimate?.high)) return { text: "", money: "", charged: false };
  const said = priceWords({ per: "", low: estimate.low, high: estimate.high }, usd);
  return { text: `Listed at ${said.text.replace(/^About /, "about ").replace(/^Under /, "under ").replace(/^No charge$/, "no charge")}`, money: said.money, charged: false };
}
