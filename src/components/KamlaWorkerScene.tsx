import React, { useEffect, useId, useRef, useState } from "react";

interface KamlaWorkerSceneProps {
  isWorking: boolean;
  isFrozen?: boolean;
  lang: "bn" | "en";
}

const WORKING_QUIPS_BN = [
  "লুঙ্গি বেঁধে জোরসে মাটি কোপাচ্ছে!",
  "এক কোপ... দুই কোপ... কাম চলছে!",
  "ঘাম ঝরছে, হাজিরা বাড়ছে!",
  "মাটি খুঁড়ে দোকানের সুনাম তুলছে!",
  "আজকে বস খুশি হয়ে বোনাস দেবে!",
];

const WORKING_QUIPS_EN = [
  "Lungi tied up — digging at full speed!",
  "Chop! Chop! Hard work in progress!",
  "Sweat dripping, daily hours ticking up!",
  "Digging deep for today's target!",
  "Boss is gonna love this hustle!",
];

const IDLE_QUIPS_BN = [
  "চা খেয়ে জিরিয়ে নিচ্ছে · কাজে নামতে চেক-ইন করুন",
  "কোদাল রেডি · ডিউটি শুরু হলেই মাঠে নামবে!",
];

const IDLE_QUIPS_EN = [
  "Chilling with tea · Check in to start digging!",
  "Spade is ready · Tap Check-In to hit the field!",
];

export const KamlaWorkerScene: React.FC<KamlaWorkerSceneProps> = ({
  isWorking,
  isFrozen = false,
  lang,
}) => {
  const uid = useId().replace(/:/g, "");
  const lungiPatternId = `stm-lungi-${uid}`;
  const gamchaPatternId = `stm-gamcha-${uid}`;

  const [isSteppingForward, setIsSteppingForward] = useState(false);
  const [quipIndex, setQuipIndex] = useState(0);
  const [tapBoost, setTapBoost] = useState(false);
  const prevWorkingRef = useRef(isWorking);

  // When transitioning from OFF-DUTY -> ON-DUTY, walk forward in lungi first, then dig!
  useEffect(() => {
    const wasWorking = prevWorkingRef.current;
    prevWorkingRef.current = isWorking;

    if (!wasWorking && isWorking && !isFrozen) {
      setIsSteppingForward(true);
      const t = window.setTimeout(() => {
        setIsSteppingForward(false);
      }, 950);
      return () => window.clearTimeout(t);
    }
    if (!isWorking) {
      setIsSteppingForward(false);
    }
  }, [isWorking, isFrozen]);

  // Rotate funny status messages gently while working
  useEffect(() => {
    if (!isWorking) return;
    const id = window.setInterval(() => {
      setQuipIndex((prev) => prev + 1);
    }, 14000);
    return () => window.clearInterval(id);
  }, [isWorking]);

  const activeDigging = isWorking && !isFrozen && !isSteppingForward;
  const quips = isWorking
    ? lang === "bn"
      ? WORKING_QUIPS_BN
      : WORKING_QUIPS_EN
    : lang === "bn"
      ? IDLE_QUIPS_BN
      : IDLE_QUIPS_EN;

  const captionText = isFrozen
    ? lang === "bn"
      ? "GPS বন্ধ! কামলা মাথা চুলকাচ্ছে — লোকেশন চালু করুন"
      : "GPS lost! Worker paused & scratching head"
    : isSteppingForward
      ? lang === "bn"
        ? "লুঙ্গি কাছা মেরে মাঠে এগিয়ে যাচ্ছে..."
        : "Tucking lungi & stepping onto the field..."
      : quips[quipIndex % quips.length];

  const bubbleText = tapBoost
    ? lang === "bn"
      ? "খপাৎ! কাম থামবে না!"
      : "Chop! No slacking!"
    : activeDigging
      ? lang === "bn"
        ? "হেইও! জোরে মারো!"
        : "Heave-ho!"
      : isFrozen
        ? lang === "bn"
          ? "নেট/GPS কই?!"
          : "Where's GPS?!"
        : lang === "bn"
          ? "এক কাপ চা খাই..."
          : "Tea break...";

  // Resting spot (left grass) vs Working spot (right soil patch)
  const workerTranslateX = isWorking ? 156 : 56;

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => {
          setQuipIndex((prev) => prev + 1);
          setTapBoost(true);
          window.setTimeout(() => setTapBoost(false), 1100);
        }}
        title={
          lang === "bn"
            ? "ট্যাপ করলে মজার কথা বদলাবে"
            : "Tap character for a funny line"
        }
        className="group relative block w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-gradient-to-b from-sky-100/90 via-emerald-50/75 to-amber-50/85 dark:from-[#0A1721] dark:via-[#0D1E18] dark:to-[#17160F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-transform active:scale-[0.995]"
      >
        <svg
          viewBox="0 0 360 116"
          className="w-full h-28 sm:h-32 block select-none"
          aria-hidden="true"
        >
          <defs>
            {/* Iconic Bangladeshi Checkered Lungi Pattern */}
            <pattern
              id={lungiPatternId}
              width="10"
              height="10"
              patternUnits="userSpaceOnUse"
            >
              <rect width="10" height="10" fill="#0F766E" />
              <rect x="0" y="0" width="5" height="5" fill="#115E59" />
              <rect x="5" y="5" width="5" height="5" fill="#134E4A" />
              <line x1="0" y1="2.5" x2="10" y2="2.5" stroke="#FDE68A" strokeWidth="0.7" strokeOpacity="0.65" />
              <line x1="2.5" y1="0" x2="2.5" y2="10" stroke="#F59E0B" strokeWidth="0.65" strokeOpacity="0.55" />
              <line x1="7.5" y1="0" x2="7.5" y2="10" stroke="#991B1B" strokeWidth="0.8" strokeOpacity="0.55" />
            </pattern>

            {/* Iconic Red & White Bangladeshi Gamcha Pattern */}
            <pattern
              id={gamchaPatternId}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
            >
              <rect width="6" height="6" fill="#DC2626" />
              <line x1="0" y1="3" x2="6" y2="3" stroke="#FEF2F2" strokeWidth="1.1" />
              <line x1="3" y1="0" x2="3" y2="6" stroke="#FEF2F2" strokeWidth="1.1" />
            </pattern>
          </defs>

          {/* Sun / Moon in rural sky */}
          <g className="dark:opacity-25">
            <circle cx="316" cy="24" r="11" fill="#FBBF24" fillOpacity="0.9" />
            <circle cx="316" cy="24" r="16" fill="#FDE68A" fillOpacity="0.32" />
          </g>
          <g className="opacity-0 dark:opacity-100">
            <circle cx="316" cy="23" r="8.5" fill="#E2E8F0" />
            <circle cx="319" cy="20" r="7" fill="#0A1721" />
            <circle cx="272" cy="18" r="1.1" fill="#E2E8F0" fillOpacity="0.65" />
            <circle cx="290" cy="31" r="0.9" fill="#E2E8F0" fillOpacity="0.55" />
            <circle cx="240" cy="15" r="1" fill="#E2E8F0" fillOpacity="0.5" />
          </g>

          {/* Soft drifting cloud */}
          <g fill="#FFFFFF" className="opacity-70 dark:opacity-10">
            <ellipse cx="86" cy="22" rx="18" ry="6" />
            <ellipse cx="97" cy="19" rx="11" ry="5.5" />
            <ellipse cx="75" cy="21" rx="9" ry="4.5" />
          </g>

          {/* Distant Village Palm / Banana Trees Silhouettes */}
          <g className="text-emerald-700/20 dark:text-emerald-400/15" fill="currentColor">
            <path d="M 18 88 Q 22 60 25 40 L 28 40 Q 25 60 23 88 Z" />
            <path d="M 26 40 Q 12 34 6 44 Q 16 42 26 42 Z" />
            <path d="M 27 40 Q 40 33 46 43 Q 36 41 27 42 Z" />
            <path d="M 26 40 Q 26 26 35 28 Q 30 34 27 40 Z" />
            <ellipse cx="142" cy="84" rx="48" ry="12" />
            <ellipse cx="268" cy="86" rx="64" ry="11" />
          </g>

          {/* Green Paddy / Grass Field Horizon */}
          <rect x="0" y="84" width="360" height="12" fill="#15803D" fillOpacity="0.28" />
          <path
            d="M 0 92 Q 60 88 120 92 T 240 92 T 360 92 L 360 116 L 0 116 Z"
            fill="#78350F"
            fillOpacity="0.88"
          />
          <path
            d="M 0 92 Q 60 88 120 92 T 240 92 T 360 92 L 360 97 L 0 97 Z"
            fill="#16A34A"
            fillOpacity="0.45"
          />

          {/* Grass Tufts on the Left Resting Area */}
          <g stroke="#16A34A" strokeWidth="1.6" strokeLinecap="round" fill="none">
            <path d="M 22 93 L 19 85 M 22 93 L 23 84 M 22 93 L 26 86" />
            <path d="M 96 93 L 94 86 M 96 93 L 99 85" />
          </g>

          {/* Steaming Clay Tea Cup on Resting Side */}
          <g transform="translate(28, 84)">
            <rect x="-5" y="7" width="14" height="2.5" rx="1" fill="#92400E" />
            <path d="M -2 0 L 6 0 L 5 7 L -1 7 Z" fill="#D97706" />
            <path d="M 5.5 1.5 Q 8.5 2 6 5" fill="none" stroke="#B45309" strokeWidth="1.1" />
            {!isWorking && (
              <g stroke="#94A3B8" strokeWidth="1.1" strokeLinecap="round" fill="none">
                <path d="M 0 -2 Q -2 -6 1 -9" className="animate-stm-kamla-steam" />
                <path d="M 3.5 -2 Q 5.5 -6 2.5 -10" className="animate-stm-kamla-steam" />
              </g>
            )}
          </g>

          {/* Rich Dug Soil Patch & Growing Dirt Mound on the Right */}
          <g transform="translate(208, 92)">
            {/* Dark dug soil pit */}
            <ellipse cx="18" cy="6" rx="22" ry="5" fill="#451A03" />
            {/* Mound of dug earth */}
            <path
              d="M 28 6 Q 42 -11 58 -5 Q 72 -9 84 6 Z"
              fill="#92400E"
            />
            <path
              d="M 34 6 Q 47 -6 60 -2 Q 70 -5 79 6 Z"
              fill="#B45309"
              fillOpacity="0.7"
            />
            <circle cx="44" cy="1" r="1.6" fill="#451A03" />
            <circle cx="62" cy="2" r="1.9" fill="#451A03" />
            <circle cx="53" cy="-2" r="1.4" fill="#451A03" />

            {/* Flying Dirt Clods & Funny Impact Text when digging! */}
            {activeDigging && (
              <g>
                <g className="animate-stm-kamla-dirt-1" transform="translate(12, 2)">
                  <circle cx="0" cy="0" r="2.6" fill="#92400E" />
                  <circle cx="6" cy="-3" r="1.8" fill="#78350F" />
                  <circle cx="3" cy="2" r="1.5" fill="#B45309" />
                </g>
                <g className="animate-stm-kamla-dirt-2" transform="translate(10, 2)">
                  <circle cx="0" cy="0" r="2.3" fill="#78350F" />
                  <circle cx="-5" cy="-4" r="1.7" fill="#B45309" />
                </g>
                <g className="animate-stm-kamla-impact" transform="translate(18, -12)">
                  <path
                    d="M -6 3 L -11 -2 M 0 1 L 0 -6 M 7 3 L 12 -2"
                    stroke="#F59E0B"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                  <text
                    x="14"
                    y="-4"
                    fontSize="8.5"
                    fontWeight="800"
                    fill="#EA580C"
                    className="dark:fill-amber-400"
                  >
                    {lang === "bn" ? "খপাৎ!" : "CHOP!"}
                  </text>
                </g>
              </g>
            )}
          </g>

          {/* BANGLADESHI LUNGI-CLAD KAMLA WORKER CHARACTER */}
          <g
            style={{
              transform: `translateX(${workerTranslateX}px)`,
              transition: "transform 950ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {/* Subtle ground shadow under feet */}
            <ellipse cx="0" cy="96" rx="16" ry="3.5" fill="#000000" fillOpacity="0.22" />

            {/* Cute Comic Dialogue Bubble above worker */}
            <g transform="translate(12, 6)">
              <rect
                x="0"
                y="0"
                width={lang === "bn" ? 104 : 92}
                height="18"
                rx="9"
                fill="#FFFFFF"
                fillOpacity="0.95"
                stroke="#CBD5E1"
                strokeWidth="0.9"
              />
              <polygon points="8,17 13,17 6,22" fill="#FFFFFF" />
              <text
                x={lang === "bn" ? 52 : 46}
                y="11.5"
                textAnchor="middle"
                fontSize="8.2"
                fontWeight="700"
                fill="#0F172A"
              >
                {bubbleText}
              </text>
            </g>

            {/* LEGS & BARE FEET */}
            <g>
              {/* Back/Left Leg */}
              <g className={isSteppingForward ? "animate-stm-kamla-leg-l" : ""}>
                <path
                  d={activeDigging ? "M -5 72 L -11 85 L -10 94" : "M -5 72 L -6 86 L -6 94"}
                  stroke="#9C6137"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  fill="none"
                />
                <ellipse
                  cx={activeDigging ? -8 : -4}
                  cy="95"
                  rx="4.8"
                  ry="2.3"
                  fill="#8D5524"
                />
              </g>

              {/* Front/Right Leg */}
              <g className={isSteppingForward ? "animate-stm-kamla-leg-r" : ""}>
                <path
                  d={activeDigging ? "M 5 72 L 10 84 L 11 94" : "M 5 72 L 6 86 L 6 94"}
                  stroke="#A86B38"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  fill="none"
                />
                <ellipse
                  cx={activeDigging ? 13 : 8}
                  cy="95"
                  rx="4.8"
                  ry="2.3"
                  fill="#9C6137"
                />
              </g>
            </g>

            {/* ICONIC CHECKERED LUNGI */}
            <g className={activeDigging ? "animate-stm-kamla-lungi" : ""}>
              {isWorking ? (
                /* Tucked Knee-High Kamla Lungi (কাছা মারা লুঙ্গি!) */
                <g>
                  <path
                    d="M -11 61 L 12 61 L 15 79 Q 3 82 -14 78 Z"
                    fill={`url(#${lungiPatternId})`}
                    stroke="#064E3B"
                    strokeWidth="0.9"
                  />
                  {/* Funny waist fold & side knot */}
                  <rect x="-11.5" y="59.5" width="24" height="4" rx="1.5" fill="#0F766E" stroke="#FDE68A" strokeWidth="0.6" />
                  <circle cx="-10" cy="63" r="2.6" fill="#115E59" stroke="#FDE68A" strokeWidth="0.5" />
                  <line x1="-2" y1="64" x2="-4" y2="78" stroke="#064E3B" strokeWidth="0.8" strokeOpacity="0.6" />
                  <line x1="5" y1="64" x2="7" y2="79" stroke="#064E3B" strokeWidth="0.8" strokeOpacity="0.6" />
                </g>
              ) : (
                /* Full-length Relaxed Lungi when Resting */
                <g>
                  <path
                    d="M -10 61 L 11 61 L 13 89 Q 1 91 -12 89 Z"
                    fill={`url(#${lungiPatternId})`}
                    stroke="#064E3B"
                    strokeWidth="0.9"
                  />
                  <rect x="-10.5" y="59.5" width="22" height="3.8" rx="1.5" fill="#0F766E" stroke="#FDE68A" strokeWidth="0.6" />
                  <line x1="1" y1="63" x2="1" y2="88" stroke="#064E3B" strokeWidth="0.8" strokeOpacity="0.55" />
                </g>
              )}
            </g>

            {/* UPPER TORSO + HEAD + ARMS + KODAL (Swings together when digging!) */}
            <g className={activeDigging ? "animate-stm-kamla-torso" : ""}>
              {/* Ganji (সাদা গেঞ্জি) + Muscular Shoulders */}
              <path
                d="M -10 41 Q 0 38 11 41 L 11 61 L -10 61 Z"
                fill="#F8FAFC"
                stroke="#CBD5E1"
                strokeWidth="0.9"
              />
              {/* Ganji neckline & arm openings */}
              <path
                d="M -4.5 40.5 Q 0 46 4.5 40.5"
                fill="#A86B38"
                stroke="#CBD5E1"
                strokeWidth="0.8"
              />
              <line x1="-5" y1="44" x2="-5" y2="59" stroke="#E2E8F0" strokeWidth="0.8" />
              <line x1="5" y1="44" x2="5" y2="59" stroke="#E2E8F0" strokeWidth="0.8" />

              {/* Neck */}
              <rect x="-3.2" y="34.5" width="6.5" height="6" rx="2" fill="#9C6137" />

              {/* HEAD & FUNNY FACE */}
              <g transform="translate(0, 26)">
                {/* Hair tuft */}
                <path d="M -8 -3 Q -9 -11 0 -11 Q 9 -11 9 -3 Z" fill="#1E293B" />
                {/* Face */}
                <circle cx="0.5" cy="0" r="9.2" fill="#A86B38" />
                {/* Left Ear */}
                <circle cx="-8.5" cy="0.5" r="2.2" fill="#9C6137" />

                {/* Iconic Red-White Gamcha Headband + Fluttering Tails */}
                <g className={activeDigging ? "animate-stm-kamla-gamcha" : ""}>
                  <path
                    d="M -9 -3.5 L -16 -6.5 L -14 -2.5 Z"
                    fill="#DC2626"
                  />
                  <path
                    d="M -9 -2.5 L -15 0.5 L -13 3 Z"
                    fill="#B91C1C"
                  />
                </g>
                <rect
                  x="-9"
                  y="-6.2"
                  width="19"
                  height="4.4"
                  rx="2"
                  fill={`url(#${gamchaPatternId})`}
                  stroke="#991B1B"
                  strokeWidth="0.6"
                />

                {/* Eyes & Expressive Eyebrows */}
                {isFrozen ? (
                  /* Confused eyes when GPS frozen */
                  <g stroke="#1E293B" strokeWidth="1.2" strokeLinecap="round" fill="none">
                    <path d="M 0.5 -0.8 L 3 -0.8" />
                    <path d="M 5.5 -0.8 L 8 -0.8" />
                    <path d="M 3 5 Q 5 3.8 7 5.2" />
                  </g>
                ) : activeDigging ? (
                  /* Determined comic effort expression */
                  <g>
                    <path d="M 0.5 -2.2 L 3.4 -1.4" stroke="#1E293B" strokeWidth="1.2" strokeLinecap="round" />
                    <path d="M 8 -2.2 L 5.2 -1.4" stroke="#1E293B" strokeWidth="1.2" strokeLinecap="round" />
                    <circle cx="2" cy="0.2" r="1.15" fill="#0F172A" />
                    <circle cx="6.6" cy="0.2" r="1.15" fill="#0F172A" />
                    {/* Funny open grin */}
                    <path d="M 2 5.2 Q 4.5 7 6.8 5.2" fill="none" stroke="#FFFFFF" strokeWidth="1.1" strokeLinecap="round" />
                  </g>
                ) : (
                  /* Relaxed happy eyes */
                  <g>
                    <circle cx="2" cy="-0.2" r="1.1" fill="#0F172A" />
                    <circle cx="6.6" cy="-0.2" r="1.1" fill="#0F172A" />
                    <path d="M 2.2 4.8 Q 4.5 6.4 6.8 4.8" fill="none" stroke="#FFFFFF" strokeWidth="1" strokeLinecap="round" />
                  </g>
                )}

                {/* Classic Handlebar Moustache (পাকানো গোঁফ) */}
                <path
                  d="M 4.4 2.3 Q 2 1.4 0 3.3 Q 2.2 3.8 4.4 3.1 Q 6.4 3.8 8.6 3.2 Q 6.8 1.4 4.4 2.3 Z"
                  fill="#0F172A"
                />

                {/* Comic Sweat Drop when Digging */}
                {activeDigging && (
                  <path
                    d="M -6 -2 Q -8 2 -6 3.5 Q -4 2 -6 -2 Z"
                    fill="#38BDF8"
                    className="animate-stm-kamla-sweat"
                  />
                )}
              </g>

              {/* ARMS + KODAL (কোদাল / SPADE) */}
              {isWorking && !isFrozen ? (
                <g className={activeDigging ? "animate-stm-kamla-kodal" : ""}>
                  {/* Left + Right Arms gripping handle */}
                  <path
                    d="M 5 44 L 18 48 L 26 42"
                    stroke="#A86B38"
                    strokeWidth="4.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                  <path
                    d="M -4 45 L 10 50 L 18 48"
                    stroke="#9C6137"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />

                  {/* Bamboo/Wood Handle of Kodal */}
                  <line
                    x1="8"
                    y1="52"
                    x2="44"
                    y2="34"
                    stroke="#92400E"
                    strokeWidth="3.3"
                    strokeLinecap="round"
                  />
                  <line
                    x1="10"
                    y1="51"
                    x2="42"
                    y2="35"
                    stroke="#B45309"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />

                  {/* Iron Kodal Blade (লোহার কোদাল ফলা) */}
                  <path
                    d="M 42 33 L 50 47 L 41 51 L 36 37 Z"
                    fill="#475569"
                    stroke="#1E293B"
                    strokeWidth="1"
                    strokeLinejoin="round"
                  />
                  <line x1="48" y1="45.5" x2="41.5" y2="49" stroke="#CBD5E1" strokeWidth="1.2" strokeLinecap="round" />

                  {/* Hands */}
                  <circle cx="18" cy="48" r="2.6" fill="#A86B38" />
                  <circle cx="26" cy="42" r="2.6" fill="#A86B38" />
                </g>
              ) : (
                /* Resting or Frozen Pose: Leaning casually on upright Kodal */
                <g>
                  {/* Upright Kodal propped on ground */}
                  <line
                    x1="19"
                    y1="32"
                    x2="19"
                    y2="90"
                    stroke="#92400E"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 15 86 L 26 88 L 25 94 L 15 92 Z"
                    fill="#475569"
                    stroke="#1E293B"
                    strokeWidth="1"
                  />
                  {/* Arm resting on kodal handle */}
                  <path
                    d="M 8 44 L 16 41 L 19 36"
                    stroke="#A86B38"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                  <circle cx="19" cy="36" r="2.5" fill="#A86B38" />
                  {/* Other arm scratching head if frozen, or resting on hip */}
                  <path
                    d={isFrozen ? "M -8 44 L -13 31 L -6 22" : "M -8 44 L -13 54 L -8 61"}
                    stroke="#9C6137"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </g>
              )}
            </g>
          </g>
        </svg>
      </button>

      {/* Clean Unboxed Status Caption (Zero-Pill Rule) */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 px-0.5">
        <span className="font-medium truncate">
          {captionText}
        </span>
        <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
          {activeDigging
            ? lang === "bn"
              ? "কামলা মোড · সক্রিয়"
              : "Kamla Mode · Active"
            : lang === "bn"
              ? "ট্যাপ করুন"
              : "Tap"}
        </span>
      </div>
    </div>
  );
};
