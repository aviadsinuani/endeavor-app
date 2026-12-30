import type { ChatTheme } from "../../types";

export interface MessengerArtProps {
  theme: ChatTheme;
  variant: "stage" | "companion" | "fab";
}

function StageScene({ theme }: { theme: ChatTheme }) {
  switch (theme) {
    case "reinette":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-rMoon" cx="76%" cy="32%" r="48%">
              <stop offset="0%" stopColor="#c93646" stopOpacity="0.28" />
              <stop offset="55%" stopColor="#4e2330" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#181317" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-rHair"
              x1="365"
              y1="22"
              x2="445"
              y2="128"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#f2dfb6" />
              <stop offset="100%" stopColor="#9e8258" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-rMoon)" />
          <circle cx="424" cy="54" r="44" fill="#b82434" opacity="0.14" />
          <circle
            cx="424"
            cy="54"
            r="32"
            stroke="#d8ba80"
            strokeOpacity="0.2"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
          <path
            d="M326 154 V64 C326 20, 512 20, 512 64 V154"
            stroke="#c8a96e"
            strokeOpacity="0.18"
            strokeWidth="1.2"
          />
          <g className="chat-anim-mist">
            <ellipse
              cx="366"
              cy="126"
              rx="110"
              ry="22"
              fill="#d9ced8"
              opacity="0.06"
            />
            <ellipse
              cx="470"
              cy="116"
              rx="85"
              ry="18"
              fill="#d9ced8"
              opacity="0.07"
            />
          </g>
          <g>
            <path
              d="M358 154 C364 114, 386 96, 420 96 C454 96, 476 114, 482 154 Z"
              fill="#1b121b"
              stroke="#c8a96e"
              strokeOpacity="0.3"
              strokeWidth="1"
            />
            <path
              d="M400 96 Q420 108 440 96"
              stroke="#d8c3a2"
              strokeOpacity="0.4"
              strokeWidth="1.2"
              fill="none"
            />
            <g opacity="0.44">
              <ellipse cx="380" cy="70" rx="11" ry="14" fill="#d9cdb8" />
              <path
                d="M367 68 C367 50, 393 50, 393 68 C390 58, 370 58, 367 68 Z"
                fill="#1a121b"
              />
              <circle cx="376" cy="70" r="1.5" fill="#c92434" />
              <circle cx="384" cy="70" r="1.5" fill="#c92434" />
              <ellipse cx="461" cy="72" rx="11" ry="14" fill="#d9cdb8" />
              <path
                d="M448 70 C448 52, 474 52, 474 70 C471 60, 451 60, 448 70 Z"
                fill="#1a121b"
              />
              <circle cx="457" cy="72" r="1.5" fill="#c92434" />
              <circle cx="465" cy="72" r="1.5" fill="#c92434" />
            </g>
            <path
              d="M382 64 C380 24, 460 24, 458 64 C456 76, 446 80, 440 76 C444 46, 396 46, 400 76 C394 80, 384 76, 382 64 Z"
              fill="#181019"
              stroke="#d8ba80"
              strokeOpacity="0.52"
              strokeWidth="1.2"
            />
            <path
              d="M390 42 C406 25, 434 25, 450 42"
              stroke="#d8ba80"
              strokeOpacity="0.42"
              strokeWidth="1"
              strokeDasharray="2.5 3"
            />
            <circle
              cx="397"
              cy="40"
              r="5"
              fill="#8f1826"
              stroke="#e2a8b0"
              strokeOpacity="0.38"
              strokeWidth="0.8"
            />
            <path
              d="M399 48 C393 66, 392 86, 399 102 L409 95 C405 78, 406 62, 408 48 Z"
              fill="url(#chat-art-rHair)"
            />
            <path
              d="M441 48 C447 66, 448 86, 441 102 L431 95 C435 78, 434 62, 432 48 Z"
              fill="url(#chat-art-rHair)"
            />
            <path
              d="M406 50 C406 38, 434 38, 434 50 C434 68, 428 80, 420 82 C412 80, 406 68, 406 50 Z"
              fill="#efe6d8"
            />
            <g
              className="chat-anim-blink"
              style={{ transformOrigin: "420px 59px" }}
            >
              <ellipse cx="413.5" cy="59" rx="2.7" ry="1.7" fill="#c41e2e" />
              <ellipse cx="426.5" cy="59" rx="2.7" ry="1.7" fill="#c41e2e" />
              <circle cx="414.3" cy="58.5" r="0.7" fill="#ffd9dc" />
              <circle cx="427.3" cy="58.5" r="0.7" fill="#ffd9dc" />
            </g>
            <g transform="rotate(-7 412 122)">
              <rect
                x="382"
                y="106"
                width="58"
                height="36"
                rx="2.5"
                fill="#ede3cf"
                stroke="#b59766"
                strokeWidth="1.2"
              />
              <path
                d="M382 107 L411 127 L440 107"
                stroke="#a68652"
                strokeWidth="1.1"
                fill="none"
              />
              <circle
                cx="411"
                cy="126"
                r="8"
                fill="#b91c2b"
                stroke="#f5b8bf"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
              <path
                d="M411 121.5 L412.3 124.7 L415.5 126 L412.3 127.3 L411 130.5 L409.7 127.3 L406.5 126 L409.7 124.7 Z"
                fill="#f8e5d0"
              />
            </g>
            <g className="chat-anim-glide-fast">
              <circle
                cx="348"
                cy="96"
                r="10"
                fill="#d9b265"
                stroke="#fff0c9"
                strokeWidth="1"
              />
              <circle
                cx="348"
                cy="96"
                r="7"
                fill="none"
                stroke="#8f6c2c"
                strokeWidth="0.9"
              />
              <text
                x="348"
                y="99.5"
                textAnchor="middle"
                fontFamily="Cinzel,serif"
                fontSize="9"
                fontWeight="700"
                fill="#5e4312"
              >
                £
              </text>
            </g>
          </g>
        </svg>
      );

    case "crane":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-cMoonGlow" cx="76%" cy="34%" r="48%">
              <stop offset="0%" stopColor="#f5e7c2" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#151a27" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-cPaperA"
              x1="326"
              y1="20"
              x2="480"
              y2="120"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#faf4e6" />
              <stop offset="100%" stopColor="#cfc3aa" />
            </linearGradient>
            <linearGradient
              id="chat-art-cPaperB"
              x1="346"
              y1="50"
              x2="446"
              y2="130"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#bfb39a" />
              <stop offset="100%" stopColor="#7c7567" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-cMoonGlow)" />
          <circle
            cx="446"
            cy="46"
            r="34"
            stroke="#e2c994"
            strokeOpacity="0.2"
            strokeWidth="1"
            strokeDasharray="4 5"
          />
          <path
            d="M462 26 A22 22 0 1 0 462 66 A17 17 0 1 1 462 26 Z"
            fill="#f3e4be"
            opacity="0.72"
          />
          <path
            d="M196 124 C266 132, 321 104, 394 88 C446 76, 488 52, 528 24"
            stroke="#e2c994"
            strokeOpacity="0.38"
            strokeWidth="1.2"
            strokeDasharray="3 5"
          />
          <g className="chat-anim-glide">
            <polygon
              points="392,78 324,24 372,90"
              fill="url(#chat-art-cPaperB)"
              stroke="#fffaf0"
              strokeOpacity="0.45"
              strokeWidth="1"
            />
            <polygon
              points="372,90 312,112 388,102"
              fill="#a29783"
              stroke="#fffaf0"
              strokeOpacity="0.35"
              strokeWidth="0.9"
            />
            <polygon
              points="372,90 432,74 410,116"
              fill="url(#chat-art-cPaperA)"
              stroke="#ffffff"
              strokeOpacity="0.55"
              strokeWidth="1"
            />
            <line
              x1="372"
              y1="90"
              x2="420"
              y2="96"
              stroke="#b59d6e"
              strokeOpacity="0.45"
              strokeWidth="0.9"
            />
            <g
              className="chat-anim-wing"
              style={{ transformOrigin: "398px 86px" }}
            >
              <polygon
                points="382,86 468,18 430,82"
                fill="url(#chat-art-cPaperA)"
                stroke="#ffffff"
                strokeOpacity="0.72"
                strokeWidth="1.1"
              />
              <line
                x1="382"
                y1="86"
                x2="456"
                y2="30"
                stroke="#c8a96e"
                strokeOpacity="0.52"
                strokeWidth="1"
              />
            </g>
            <polygon
              points="424,82 472,56 440,92"
              fill="#efe6d2"
              stroke="#ffffff"
              strokeOpacity="0.5"
              strokeWidth="0.9"
            />
            <polygon points="472,56 495,63 466,67" fill="#e5cb94" />
            <g transform="rotate(14 490 70)">
              <rect
                x="482"
                y="66"
                width="18"
                height="7"
                rx="3"
                fill="#f7efdc"
                stroke="#c9a55b"
                strokeWidth="1"
              />
              <line
                x1="491"
                y1="66"
                x2="491"
                y2="73"
                stroke="#b91c2b"
                strokeWidth="1.8"
              />
            </g>
          </g>
          <circle
            cx="348"
            cy="34"
            r="1.8"
            fill="#f6e2b4"
            className="chat-anim-twinkle"
          />
          <circle
            cx="500"
            cy="108"
            r="1.6"
            fill="#f6e2b4"
            className="chat-anim-twinkle-slow"
          />
        </svg>
      );

    case "azik":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-aGlow" cx="76%" cy="44%" r="48%">
              <stop offset="0%" stopColor="#7ab396" stopOpacity="0.22" />
              <stop offset="60%" stopColor="#c49560" stopOpacity="0.09" />
              <stop offset="100%" stopColor="#171613" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-aCopper"
              x1="294"
              y1="100"
              x2="368"
              y2="128"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#e5b884" />
              <stop offset="50%" stopColor="#a87443" />
              <stop offset="100%" stopColor="#694626" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-aGlow)" />
          <circle
            cx="352"
            cy="112"
            r="24"
            stroke="#8ec9b0"
            strokeOpacity="0.22"
            strokeWidth="1"
          />
          <circle
            cx="352"
            cy="112"
            r="42"
            stroke="#8ec9b0"
            strokeOpacity="0.12"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <g>
            <path
              d="M366 154 C370 88, 388 24, 428 16 C468 24, 486 88, 490 154 Z"
              fill="#201c16"
              stroke="#c49560"
              strokeOpacity="0.44"
              strokeWidth="1.2"
            />
            <path
              d="M394 88 C394 44, 408 28, 428 25 C448 28, 462 44, 462 88 C448 98, 408 98, 394 88 Z"
              fill="#0d0b09"
            />
            <path
              d="M409 58 C409 38, 447 38, 447 58 C447 70, 441 76, 437 83 L419 83 C415 76, 409 70, 409 58 Z"
              fill="#ebe3d2"
            />
            <path
              d="M420 83 V89 M425 83 V90 M431 83 V90 M436 83 V89"
              stroke="#262019"
              strokeWidth="1.4"
            />
            <path d="M425.5 72 L428 66.5 L430.5 72 Z" fill="#17130f" />
            <ellipse cx="419" cy="61" rx="5.2" ry="4" fill="#14110e" />
            <ellipse cx="437" cy="61" rx="5.2" ry="4" fill="#14110e" />
            <g
              className="chat-anim-flame"
              style={{ transformOrigin: "419px 61px" }}
            >
              <circle cx="419" cy="61" r="2.2" fill="#8ec9b0" />
              <path
                d="M419 55 C421 58, 421 61, 419 62 C417 61, 417 58, 419 55 Z"
                fill="#c7f2df"
              />
            </g>
            <g
              className="chat-anim-flame"
              style={{ transformOrigin: "437px 61px" }}
            >
              <circle cx="437" cy="61" r="2.2" fill="#8ec9b0" />
              <path
                d="M437 55 C439 58, 439 61, 437 62 C435 61, 435 58, 437 55 Z"
                fill="#c7f2df"
              />
            </g>
            <path
              d="M428 96 V142"
              stroke="#d8ceb9"
              strokeOpacity="0.42"
              strokeWidth="2.5"
            />
            <path
              d="M412 108 Q428 114 444 108 M410 120 Q428 126 446 120 M413 132 Q428 137 443 132"
              stroke="#d8ceb9"
              strokeOpacity="0.35"
              strokeWidth="2"
              fill="none"
              strokeLinecap="round"
            />
            <g transform="rotate(-10 468 124)">
              <rect
                x="450"
                y="114"
                width="38"
                height="16"
                rx="4"
                fill="#ede3cf"
                stroke="#b89362"
                strokeWidth="1.1"
              />
              <line
                x1="469"
                y1="114"
                x2="469"
                y2="130"
                stroke="#7ab396"
                strokeWidth="2.2"
              />
            </g>
          </g>
          <g transform="rotate(-18 354 112)" className="chat-anim-glide-slow">
            <rect
              x="316"
              y="102"
              width="74"
              height="17"
              rx="8.5"
              fill="url(#chat-art-aCopper)"
              stroke="#f2d6ae"
              strokeOpacity="0.52"
              strokeWidth="1"
            />
            <line
              x1="334"
              y1="102"
              x2="334"
              y2="119"
              stroke="#3c2614"
              strokeWidth="1.6"
            />
            <line
              x1="370"
              y1="102"
              x2="370"
              y2="119"
              stroke="#3c2614"
              strokeWidth="1.6"
            />
            <circle
              cx="384"
              cy="110.5"
              r="5"
              fill="none"
              stroke="#e5b884"
              strokeWidth="1.8"
            />
          </g>
        </svg>
      );

    case "doll":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-dAura" cx="76%" cy="42%" r="48%">
              <stop offset="0%" stopColor="#c4a6f0" stopOpacity="0.24" />
              <stop offset="55%" stopColor="#6b529c" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#16141e" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-dCloak"
              x1="395"
              y1="62"
              x2="475"
              y2="154"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#3a2f54" />
              <stop offset="100%" stopColor="#1d182b" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-dAura)" />
          <g opacity="0.34">
            <circle cx="352" cy="64" r="18" stroke="#cbb6eb" strokeWidth="1.2" />
            <path
              d="M343 79 L336 134 H368 L361 79"
              stroke="#cbb6eb"
              strokeWidth="1.2"
              fill="rgba(186,162,224,0.06)"
            />
            <circle
              cx="352"
              cy="64"
              r="2.2"
              fill="#f0e4ff"
              className="chat-anim-twinkle"
            />
            <circle
              cx="344"
              cy="96"
              r="1.4"
              fill="#d9c6f5"
              className="chat-anim-twinkle-slow"
            />
            <circle
              cx="358"
              cy="114"
              r="1.5"
              fill="#f0e4ff"
              className="chat-anim-twinkle"
            />
          </g>
          <g className="chat-anim-glide">
            <path
              d="M396 144 C400 106, 414 90, 438 90 C462 90, 476 106, 480 144 C464 150, 412 150, 396 144 Z"
              fill="url(#chat-art-dCloak)"
              stroke="#cbb6eb"
              strokeOpacity="0.42"
              strokeWidth="1.1"
            />
            <path
              d="M422 92 Q438 103 454 92"
              stroke="#f0e8f8"
              strokeOpacity="0.65"
              strokeWidth="1.4"
              fill="none"
            />
            <circle cx="438" cy="98" r="3" fill="#d8b878" />
            <path
              d="M412 60 C408 76, 412 92, 418 98 L424 88 C421 76, 421 66, 422 58 Z"
              fill="#4f3738"
            />
            <path
              d="M464 60 C468 76, 464 92, 458 98 L452 88 C455 76, 455 66, 454 58 Z"
              fill="#4f3738"
            />
            <path d="M415 56 C415 32, 461 32, 461 56 Z" fill="#4f3738" />
            <path
              d="M438 34 L424 26 L427 38 Z M438 34 L452 26 L449 38 Z"
              fill="#9c7cc9"
              stroke="#e4d6f8"
              strokeOpacity="0.45"
              strokeWidth="0.9"
            />
            <circle cx="438" cy="34" r="3" fill="#e2c891" />
            <circle
              cx="438"
              cy="63"
              r="18.5"
              fill="#f3ece6"
              stroke="#cbb6eb"
              strokeOpacity="0.3"
              strokeWidth="0.8"
            />
            <ellipse
              cx="427"
              cy="69"
              rx="3.2"
              ry="1.8"
              fill="#d99aa8"
              opacity="0.38"
            />
            <ellipse
              cx="449"
              cy="69"
              rx="3.2"
              ry="1.8"
              fill="#d99aa8"
              opacity="0.38"
            />
            <g
              className="chat-anim-blink"
              style={{ transformOrigin: "438px 63px" }}
            >
              <circle cx="431.5" cy="63" r="3.4" fill="#231c33" />
              <circle cx="444.5" cy="63" r="3.4" fill="#231c33" />
              <circle cx="432.6" cy="61.8" r="1.1" fill="#f3ecff" />
              <circle cx="445.6" cy="61.8" r="1.1" fill="#f3ecff" />
            </g>
            <g transform="rotate(-6 438 122)">
              <rect
                x="415"
                y="109"
                width="46"
                height="28"
                rx="2.5"
                fill="#f3ecdf"
                stroke="#bfa882"
                strokeWidth="1"
              />
              <line
                x1="438"
                y1="109"
                x2="438"
                y2="137"
                stroke="#9b78cf"
                strokeWidth="2"
              />
              <line
                x1="415"
                y1="123"
                x2="461"
                y2="123"
                stroke="#9b78cf"
                strokeWidth="1.6"
              />
              <circle cx="438" cy="123" r="3.6" fill="#e2c891" />
            </g>
          </g>
          <circle
            cx="496"
            cy="42"
            r="1.8"
            fill="#ebe0fa"
            className="chat-anim-twinkle"
          />
          <circle
            cx="388"
            cy="36"
            r="1.4"
            fill="#e2c891"
            className="chat-anim-twinkle-slow"
          />
        </svg>
      );

    case "hela":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-hMoon" cx="76%" cy="38%" r="48%">
              <stop offset="0%" stopColor="#d4dff2" stopOpacity="0.22" />
              <stop offset="55%" stopColor="#6e7a96" stopOpacity="0.09" />
              <stop offset="100%" stopColor="#14161b" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-hSilver"
              x1="395"
              y1="36"
              x2="470"
              y2="122"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#eef2fa" />
              <stop offset="48%" stopColor="#b4bfd4" />
              <stop offset="100%" stopColor="#677185" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-hMoon)" />
          <circle
            cx="436"
            cy="72"
            r="46"
            stroke="#c4cfe6"
            strokeOpacity="0.2"
            strokeWidth="1"
            strokeDasharray="3 5"
          />
          <path
            d="M368 32 A20 20 0 1 0 368 68 A15 15 0 1 1 368 32 Z"
            fill="#dce5f5"
            opacity="0.62"
          />
          <ellipse
            cx="436"
            cy="134"
            rx="58"
            ry="14"
            fill="#202330"
            stroke="#9aa6bf"
            strokeOpacity="0.32"
            strokeWidth="1"
          />
          <path
            d="M372 132 C356 118, 344 106, 336 92"
            stroke="#8e9bb5"
            strokeOpacity="0.45"
            strokeWidth="1.2"
            fill="none"
          />
          <circle cx="336" cy="90" r="4.5" fill="#9ea6cf" opacity="0.65" />
          <circle cx="348" cy="106" r="3.5" fill="#b4bcd9" opacity="0.55" />
          <path
            d="M498 130 C510 116, 518 104, 524 90"
            stroke="#8e9bb5"
            strokeOpacity="0.4"
            strokeWidth="1.2"
            fill="none"
          />
          <circle cx="524" cy="88" r="4" fill="#9ea6cf" opacity="0.6" />
          <g className="chat-anim-glide-slow">
            <path
              d="M402 74 C402 40, 470 40, 470 74 C470 90, 461 98, 456 108 L454 122 C444 127, 428 127, 418 122 L416 108 C411 98, 402 90, 402 74 Z"
              fill="url(#chat-art-hSilver)"
              stroke="#f2f6ff"
              strokeOpacity="0.55"
              strokeWidth="1.2"
            />
            <path
              d="M436 50 L438 56 L444 58 L438 60 L436 66 L434 60 L428 58 L434 56 Z"
              fill="#4f586b"
              opacity="0.55"
            />
            <path
              d="M416 58 Q436 44 456 58"
              stroke="#4f586b"
              strokeOpacity="0.35"
              strokeWidth="1"
              fill="none"
            />
            <ellipse cx="422" cy="82" rx="9" ry="7" fill="#171a22" />
            <ellipse cx="450" cy="82" rx="9" ry="7" fill="#171a22" />
            <circle
              cx="422"
              cy="82"
              r="2.6"
              fill="#c7d6f5"
              className="chat-anim-flame"
            />
            <circle
              cx="450"
              cy="82"
              r="2.6"
              fill="#c7d6f5"
              className="chat-anim-flame"
            />
            <path d="M432 98 L436 90 L440 98 Z" fill="#1c202a" />
            <path
              d="M425 113 V122 M432 114 V123 M440 114 V123 M447 113 V122"
              stroke="#3c4354"
              strokeWidth="1.3"
            />
          </g>
          <circle
            cx="394"
            cy="40"
            r="1.6"
            fill="#eef2fa"
            className="chat-anim-twinkle"
          />
          <circle
            cx="486"
            cy="52"
            r="1.5"
            fill="#c7d6f5"
            className="chat-anim-twinkle-slow"
          />
        </svg>
      );

    case "lantern":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-lGlow" cx="76%" cy="54%" r="48%">
              <stop offset="0%" stopColor="#f5c678" stopOpacity="0.32" />
              <stop offset="48%" stopColor="#5db8ac" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#11181c" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-lBrass"
              x1="395"
              y1="24"
              x2="465"
              y2="140"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#e5be7a" />
              <stop offset="50%" stopColor="#a87f42" />
              <stop offset="100%" stopColor="#694d24" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-lGlow)" />
          <g opacity="0.26">
            <circle
              cx="352"
              cy="76"
              r="32"
              stroke="#8ec9c2"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
            <path
              d="M352 40 L356 72 L388 76 L356 80 L352 112 L348 80 L316 76 L348 72 Z"
              stroke="#deb87a"
              strokeWidth="0.9"
              fill="rgba(222,184,122,0.08)"
            />
          </g>
          <g className="chat-anim-mist">
            <path
              d="M260 132 Q330 120 400 132 T540 128"
              stroke="#8ec9c2"
              strokeOpacity="0.24"
              strokeWidth="1.4"
              fill="none"
            />
            <path
              d="M280 142 Q350 132 420 142 T540 138"
              stroke="#8ec9c2"
              strokeOpacity="0.16"
              strokeWidth="1.2"
              fill="none"
            />
          </g>
          <g
            className="chat-anim-sway"
            style={{ transformOrigin: "438px 10px" }}
          >
            <circle
              cx="438"
              cy="18"
              r="7"
              stroke="url(#chat-art-lBrass)"
              strokeWidth="2.2"
            />
            <path
              d="M416 38 C418 26, 458 26, 460 38 Z"
              fill="url(#chat-art-lBrass)"
            />
            <rect
              x="410"
              y="38"
              width="56"
              height="7"
              rx="3"
              fill="url(#chat-art-lBrass)"
            />
            <rect
              x="416"
              y="45"
              width="44"
              height="62"
              rx="6"
              fill="rgba(248, 212, 138, 0.14)"
              stroke="#e5be7a"
              strokeOpacity="0.55"
              strokeWidth="1.2"
            />
            <line
              x1="427"
              y1="45"
              x2="427"
              y2="107"
              stroke="#c89c56"
              strokeOpacity="0.55"
              strokeWidth="1.3"
            />
            <line
              x1="449"
              y1="45"
              x2="449"
              y2="107"
              stroke="#c89c56"
              strokeOpacity="0.55"
              strokeWidth="1.3"
            />
            <ellipse
              cx="438"
              cy="78"
              rx="15"
              ry="18"
              fill="#6fd4c5"
              opacity="0.22"
              className="chat-anim-flame"
            />
            <path
              d="M438 56 C446 69, 445 84, 438 91 C431 84, 430 69, 438 56 Z"
              fill="#f7c873"
              className="chat-anim-flame"
              style={{ transformOrigin: "438px 88px" }}
            />
            <path
              d="M438 66 C442 74, 441 83, 438 88 C435 83, 434 74, 438 66 Z"
              fill="#fff6da"
            />
            <rect
              x="408"
              y="107"
              width="60"
              height="8"
              rx="3"
              fill="url(#chat-art-lBrass)"
            />
            <path
              d="M414 115 H462 L456 130 H420 Z"
              fill="url(#chat-art-lBrass)"
              stroke="#5c421d"
              strokeWidth="0.9"
            />
          </g>
          <circle
            cx="388"
            cy="54"
            r="2"
            fill="#8ee3d6"
            className="chat-anim-twinkle"
          />
          <circle
            cx="492"
            cy="72"
            r="1.8"
            fill="#f5cf86"
            className="chat-anim-twinkle-slow"
          />
          <circle
            cx="478"
            cy="36"
            r="1.4"
            fill="#8ee3d6"
            className="chat-anim-twinkle"
          />
        </svg>
      );

    case "medieval":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-mCandle" cx="72%" cy="56%" r="48%">
              <stop offset="0%" stopColor="#f5be6b" stopOpacity="0.32" />
              <stop offset="55%" stopColor="#b56c2e" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#1b1612" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-mRobe"
              x1="390"
              y1="60"
              x2="480"
              y2="154"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#5a262a" />
              <stop offset="100%" stopColor="#2a1316" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-mCandle)" />
          <g opacity="0.28">
            <path
              d="M312 154 V44 C312 16, 514 16, 514 44 V154"
              stroke="#d4a664"
              strokeWidth="1.2"
            />
            <line
              x1="322"
              y1="54"
              x2="504"
              y2="54"
              stroke="#c89a5a"
              strokeWidth="1"
            />
            <line
              x1="322"
              y1="92"
              x2="504"
              y2="92"
              stroke="#c89a5a"
              strokeWidth="1"
            />
            <rect x="330" y="34" width="7" height="20" rx="1" fill="#6b4428" />
            <rect x="339" y="38" width="6" height="16" rx="1" fill="#4f2c26" />
            <rect x="347" y="32" width="8" height="22" rx="1" fill="#7c5634" />
            <rect x="358" y="36" width="6" height="18" rx="1" fill="#3e4b3c" />
            <rect x="468" y="35" width="7" height="19" rx="1" fill="#6b4428" />
            <rect x="477" y="32" width="8" height="22" rx="1" fill="#522c28" />
            <rect x="488" y="37" width="6" height="17" rx="1" fill="#7a5735" />
          </g>
          <g>
            <ellipse
              cx="352"
              cy="84"
              rx="16"
              ry="18"
              fill="#f5be6b"
              opacity="0.16"
              className="chat-anim-flame"
            />
            <path
              d="M352 72 C356 79, 355 85, 352 87 C349 85, 348 79, 352 72 Z"
              fill="#ffd98a"
              className="chat-anim-flame"
              style={{ transformOrigin: "352px 86px" }}
            />
            <path
              d="M352 78 C353.8 82, 353.5 85, 352 86 C350.5 85, 350.2 82, 352 78 Z"
              fill="#fff7dc"
            />
            <rect
              x="346"
              y="88"
              width="12"
              height="28"
              rx="2"
              fill="#e8dcc4"
              stroke="#bfa985"
              strokeWidth="0.9"
            />
            <path d="M341 116 H363 L358 124 H346 Z" fill="#c99958" />
            <rect x="349" y="124" width="6" height="14" fill="#a87a3e" />
            <ellipse cx="352" cy="139" rx="14" ry="4" fill="#c99958" />
          </g>
          <g>
            <path
              d="M378 154 C382 108, 404 92, 434 92 C464 92, 486 108, 492 154 Z"
              fill="url(#chat-art-mRobe)"
              stroke="#d4a664"
              strokeOpacity="0.38"
              strokeWidth="1.1"
            />
            <path
              d="M412 93 L424 128 M456 93 L444 128"
              stroke="#d4a664"
              strokeOpacity="0.45"
              strokeWidth="1.5"
            />
            <path
              d="M408 48 C406 28, 462 28, 460 48 C452 44, 416 44, 408 48 Z"
              fill="#441f22"
              stroke="#d4a664"
              strokeOpacity="0.45"
              strokeWidth="1"
            />
            <path
              d="M415 50 C415 40, 453 40, 453 50 C453 68, 446 79, 434 82 C422 79, 415 68, 415 50 Z"
              fill="#e5cbb0"
            />
            <path
              d="M418 68 C421 82, 427 89, 434 90 C441 89, 447 82, 450 68 C444 74, 424 74, 418 68 Z"
              fill="#b7aa98"
            />
            <circle
              cx="426"
              cy="58"
              r="5"
              fill="rgba(255,235,195,0.12)"
              stroke="#ddb472"
              strokeWidth="1.2"
            />
            <circle
              cx="442"
              cy="58"
              r="5"
              fill="rgba(255,235,195,0.12)"
              stroke="#ddb472"
              strokeWidth="1.2"
            />
            <line
              x1="431"
              y1="58"
              x2="437"
              y2="58"
              stroke="#ddb472"
              strokeWidth="1.1"
            />
            <circle cx="426" cy="58" r="1.4" fill="#3a281c" />
            <circle cx="442" cy="58" r="1.4" fill="#3a281c" />
            <g transform="translate(390, 112)">
              <path
                d="M4 26 Q24 18 44 26 L44 4 Q24 -3 4 4 Z"
                fill="#f3e8d2"
                stroke="#b58d54"
                strokeWidth="1.1"
              />
              <path
                d="M44 26 Q64 18 84 26 L84 4 Q64 -3 44 4 Z"
                fill="#ebe0c7"
                stroke="#b58d54"
                strokeWidth="1.1"
              />
              <line
                x1="12"
                y1="10"
                x2="36"
                y2="9"
                stroke="#8a6c44"
                strokeOpacity="0.55"
                strokeWidth="1.1"
              />
              <line
                x1="12"
                y1="15"
                x2="34"
                y2="14"
                stroke="#8a6c44"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
              <rect
                x="52"
                y="7"
                width="8"
                height="8"
                rx="1"
                fill="#a82c34"
                opacity="0.8"
              />
              <line
                x1="63"
                y1="10"
                x2="77"
                y2="10"
                stroke="#8a6c44"
                strokeOpacity="0.55"
                strokeWidth="1.1"
              />
              <line
                x1="52"
                y1="18"
                x2="76"
                y2="17"
                stroke="#8a6c44"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
            </g>
          </g>
        </svg>
      );

    case "monk":
      return (
        <svg
          width="100%"
          height="154"
          viewBox="0 0 540 154"
          preserveAspectRatio="xMaxYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="chat-art-mkMoon" cx="76%" cy="32%" r="48%">
              <stop offset="0%" stopColor="#dbe6d2" stopOpacity="0.18" />
              <stop offset="60%" stopColor="#8ca684" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#151714" stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id="chat-art-mkHabit"
              x1="380"
              y1="30"
              x2="485"
              y2="154"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#353930" />
              <stop offset="100%" stopColor="#1d201a" />
            </linearGradient>
          </defs>
          <rect width="540" height="154" fill="url(#chat-art-mkMoon)" />
          <g opacity="0.34">
            <path
              d="M332 154 V52 Q358 14 384 52 V154"
              fill="rgba(220,232,212,0.06)"
              stroke="#b5c4a8"
              strokeWidth="1.2"
            />
            <line
              x1="358"
              y1="26"
              x2="358"
              y2="146"
              stroke="#b5c4a8"
              strokeOpacity="0.45"
              strokeWidth="1"
            />
            <line
              x1="334"
              y1="74"
              x2="382"
              y2="74"
              stroke="#b5c4a8"
              strokeOpacity="0.45"
              strokeWidth="1"
            />
            <circle
              cx="358"
              cy="48"
              r="7"
              stroke="#b5c4a8"
              strokeOpacity="0.55"
              strokeWidth="1"
            />
          </g>
          <g>
            <path
              d="M378 154 C382 96, 400 32, 438 22 C476 32, 492 96, 496 154 Z"
              fill="url(#chat-art-mkHabit)"
              stroke="#a8be9b"
              strokeOpacity="0.36"
              strokeWidth="1.1"
            />
            <path
              d="M408 86 C408 46, 420 32, 438 30 C456 32, 468 46, 468 86 C456 96, 420 96, 408 86 Z"
              fill="#131611"
            />
            <path
              d="M420 58 C420 42, 456 42, 456 58 C456 72, 449 82, 438 84 C427 82, 420 72, 420 58 Z"
              fill="#e2cbb2"
            />
            <path
              d="M426 55 Q431 53 435 55 M441 55 Q445 53 450 55"
              stroke="#e8e4da"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M427 61 Q431 63 435 61 M441 61 Q445 63 449 61"
              stroke="#3a332a"
              strokeWidth="1.3"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M420 68 C420 90, 427 110, 438 116 C449 110, 456 90, 456 68 C448 75, 428 75, 420 68 Z"
              fill="#e6e3d8"
              stroke="#c8c5b8"
              strokeWidth="0.8"
            />
            <path
              d="M432 84 C433 96, 435 104, 438 112 M444 84 C443 96, 441 104, 438 112"
              stroke="#bebbb0"
              strokeWidth="0.9"
            />
            <circle cx="406" cy="116" r="3" fill="#8f6c47" />
            <circle cx="412" cy="123" r="3" fill="#8f6c47" />
            <circle cx="420" cy="128" r="3" fill="#8f6c47" />
            <circle cx="429" cy="131" r="3" fill="#8f6c47" />
            <g transform="translate(446, 108)">
              <rect
                x="0"
                y="14"
                width="44"
                height="20"
                rx="3"
                fill="#ede6d4"
                stroke="#a89e82"
                strokeWidth="1"
              />
              <line
                x1="7"
                y1="21"
                x2="34"
                y2="21"
                stroke="#6f6a5c"
                strokeOpacity="0.55"
                strokeWidth="1"
              />
              <line
                x1="7"
                y1="27"
                x2="28"
                y2="27"
                stroke="#6f6a5c"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
              <path
                d="M24 22 C30 6, 44 -4, 52 -10 C48 4, 38 16, 26 23 Z"
                fill="#f2efe6"
                stroke="#c5c0b2"
                strokeWidth="0.8"
              />
              <line
                x1="22"
                y1="24"
                x2="48"
                y2="-6"
                stroke="#9e9784"
                strokeWidth="1"
              />
            </g>
          </g>
        </svg>
      );

    case "default":
    default:
      return null;
  }
}

function ComposerCompanion({ theme }: { theme: ChatTheme }) {
  switch (theme) {
    case "reinette":
      return (
        <svg width="62" height="28" viewBox="0 0 62 28" fill="none" aria-hidden="true">
          <circle cx="48" cy="17" r="9" fill="#d9b265" stroke="#fff0c9" strokeWidth="1" />
          <circle cx="48" cy="17" r="6" fill="none" stroke="#8f6c2c" strokeWidth="0.8" />
          <text
            x="48"
            y="20.5"
            textAnchor="middle"
            fontFamily="Cinzel,serif"
            fontSize="8.5"
            fontWeight="700"
            fill="#5e4312"
          >
            £
          </text>
          <path
            d="M6 22 Q20 6 36 16"
            stroke="#c93847"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="36" cy="16" r="2.2" fill="#e8c382" />
        </svg>
      );
    case "crane":
      return (
        <svg
          width="52"
          height="34"
          viewBox="0 0 60 40"
          fill="none"
          aria-hidden="true"
          className="chat-anim-glide-fast"
        >
          <polygon points="26,24 8,8 20,28" fill="#b9ad94" />
          <polygon points="20,28 6,34 28,31" fill="#8e8575" />
          <polygon points="20,28 42,24 32,36" fill="#f5efe2" />
          <polygon
            points="24,26 48,6 38,26"
            fill="#faf4e6"
            stroke="#c8a96e"
            strokeOpacity="0.5"
          />
          <polygon points="38,26 52,18 44,29" fill="#e6dcc6" />
          <polygon points="52,18 58,20 50,22" fill="#e2c994" />
        </svg>
      );
    case "azik":
      return (
        <svg width="66" height="24" viewBox="0 0 66 24" fill="none" aria-hidden="true">
          <rect
            x="6"
            y="7"
            width="46"
            height="11"
            rx="5.5"
            fill="#c99962"
            stroke="#f2d6ae"
            strokeOpacity="0.5"
          />
          <line x1="18" y1="7" x2="18" y2="18" stroke="#422a16" strokeWidth="1.4" />
          <line x1="40" y1="7" x2="40" y2="18" stroke="#422a16" strokeWidth="1.4" />
          <circle cx="55" cy="12.5" r="4" fill="none" stroke="#dfb27c" strokeWidth="1.5" />
        </svg>
      );
    case "doll":
      return (
        <svg width="60" height="24" viewBox="0 0 60 24" fill="none" aria-hidden="true">
          <circle cx="14" cy="12" r="6" stroke="#cbb6eb" strokeWidth="1.5" />
          <circle cx="14" cy="12" r="2" fill="#e2c891" />
          <line
            x1="20"
            y1="12"
            x2="52"
            y2="12"
            stroke="#cbb6eb"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <line x1="44" y1="12" x2="44" y2="18" stroke="#cbb6eb" strokeWidth="1.5" />
          <line x1="50" y1="12" x2="50" y2="16" stroke="#cbb6eb" strokeWidth="1.5" />
        </svg>
      );
    case "hela":
      return (
        <svg width="46" height="28" viewBox="0 0 46 28" fill="none" aria-hidden="true">
          <path d="M27 5 A10 10 0 1 0 27 23 A7.5 7.5 0 1 1 27 5 Z" fill="#cfd8eb" />
          <circle cx="34" cy="10" r="1.6" fill="#eef2fa" />
        </svg>
      );
    case "lantern":
      return (
        <svg width="42" height="32" viewBox="0 0 42 32" fill="none" aria-hidden="true">
          <rect
            x="14"
            y="8"
            width="14"
            height="17"
            rx="3"
            fill="rgba(248,212,138,0.16)"
            stroke="#d9ae6c"
            strokeWidth="1.2"
          />
          <path
            d="M21 11 C24 15, 23 20, 21 22 C19 20, 18 15, 21 11 Z"
            fill="#f7c873"
            className="chat-anim-flame"
            style={{ transformOrigin: "21px 21px" }}
          />
          <line x1="12" y1="8" x2="30" y2="8" stroke="#d9ae6c" strokeWidth="1.6" />
          <line x1="12" y1="25" x2="30" y2="25" stroke="#d9ae6c" strokeWidth="1.8" />
        </svg>
      );
    case "medieval":
      return (
        <svg width="58" height="30" viewBox="0 0 58 30" fill="none" aria-hidden="true">
          <rect
            x="34"
            y="14"
            width="14"
            height="12"
            rx="3"
            fill="#2c211a"
            stroke="#d4a664"
            strokeWidth="1"
          />
          <rect x="37" y="11" width="8" height="3" rx="1" fill="#c49552" />
          <path
            d="M40 12 C34 2, 18 2, 8 10 C18 9, 30 12, 38 15 Z"
            fill="#efe6d4"
            stroke="#bfa985"
            strokeWidth="0.8"
          />
        </svg>
      );
    case "monk":
      return (
        <svg width="42" height="34" viewBox="0 0 42 34" fill="none" aria-hidden="true">
          <path
            d="M21 5 C24 10, 23 14, 21 16 C19 14, 18 10, 21 5 Z"
            fill="#ffd98a"
            className="chat-anim-flame"
            style={{ transformOrigin: "21px 15px" }}
          />
          <rect
            x="17"
            y="16"
            width="8"
            height="15"
            rx="2"
            fill="#e8e2d2"
            stroke="#b8b2a2"
            strokeWidth="0.8"
          />
          <ellipse cx="21" cy="31" rx="10" ry="2.5" fill="#7d8c74" />
        </svg>
      );
    case "default":
    default:
      return null;
  }
}

function FabIcon({ theme }: { theme: ChatTheme }) {
  switch (theme) {
    case "reinette":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <circle
            cx="20"
            cy="20"
            r="18"
            fill="#1b1118"
            stroke="#c8a96e"
            strokeOpacity="0.5"
          />
          <rect x="9" y="13" width="22" height="15" rx="2" fill="#ede3cf" />
          <path d="M9 14 L20 22 L31 14" stroke="#a68652" strokeWidth="1.1" />
          <circle cx="20" cy="21" r="4" fill="#b91c2b" />
        </svg>
      );
    case "crane":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <polygon points="18,22 6,10 14,25" fill="#b9ad94" />
          <polygon points="14,25 28,20 22,31" fill="#f5efe2" />
          <polygon points="16,24 33,8 26,23" fill="#faf4e6" />
          <polygon points="26,23 36,17 30,26" fill="#e2c994" />
        </svg>
      );
    case "azik":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <g transform="rotate(-22 20 20)">
            <rect
              x="5"
              y="15"
              width="26"
              height="9"
              rx="4.5"
              fill="#cf9f6a"
              stroke="#f5dfc0"
            />
            <circle
              cx="33"
              cy="19.5"
              r="3"
              fill="none"
              stroke="#cf9f6a"
              strokeWidth="1.5"
            />
          </g>
        </svg>
      );
    case "doll":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <circle cx="20" cy="16" r="6" stroke="#cbb6eb" strokeWidth="1.6" />
          <path
            d="M17 21 L14 33 H26 L23 21"
            stroke="#cbb6eb"
            strokeWidth="1.5"
            fill="rgba(186,162,224,0.14)"
          />
        </svg>
      );
    case "hela":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <path
            d="M11 19 C11 10, 29 10, 29 19 C29 24, 26 26, 25 30 H15 C14 26, 11 24, 11 19 Z"
            fill="#cfd8eb"
          />
          <circle cx="16.5" cy="20" r="2.2" fill="#171a22" />
          <circle cx="23.5" cy="20" r="2.2" fill="#171a22" />
        </svg>
      );
    case "lantern":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <rect
            x="13"
            y="10"
            width="14"
            height="18"
            rx="3"
            fill="rgba(248,212,138,0.18)"
            stroke="#d9ae6c"
            strokeWidth="1.4"
          />
          <path
            d="M20 13 C23 17, 22 22, 20 24 C18 22, 17 17, 20 13 Z"
            fill="#f7c873"
          />
          <line x1="11" y1="10" x2="29" y2="10" stroke="#d9ae6c" strokeWidth="1.8" />
          <line x1="11" y1="28" x2="29" y2="28" stroke="#d9ae6c" strokeWidth="1.8" />
        </svg>
      );
    case "medieval":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <path
            d="M6 28 Q13 24 20 28 L20 12 Q13 8 6 12 Z"
            fill="#efe4cf"
            stroke="#c49552"
          />
          <path
            d="M20 28 Q27 24 34 28 L34 12 Q27 8 20 12 Z"
            fill="#e5d7be"
            stroke="#c49552"
          />
        </svg>
      );
    case "monk":
      return (
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <path
            d="M20 7 C23 12, 22 16, 20 18 C18 16, 17 12, 20 7 Z"
            fill="#ffd98a"
          />
          <rect x="16" y="18" width="8" height="14" rx="2" fill="#e8e2d2" />
          <ellipse cx="20" cy="32" rx="10" ry="2.5" fill="#8fa386" />
        </svg>
      );
    case "default":
    default:
      return null;
  }
}

export default function MessengerArt({ theme, variant }: MessengerArtProps) {
  if (variant === "stage") return <StageScene theme={theme} />;
  if (variant === "companion") return <ComposerCompanion theme={theme} />;
  return <FabIcon theme={theme} />;
}
