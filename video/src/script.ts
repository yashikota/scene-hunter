// 紹介動画の台本。title は画面に大きく出す見出し、line は字幕（あとで読み上げる文）。
// 見出しの多くは LP の「遊び方」と同じ言葉（messages/{言語}.json の lp_step_*）にそろえてある。
import type { Locale } from "./locales";

/** 場面の並び（動画の順）。 */
export const SCENE_IDS = [
  "intro",
  "lobby",
  "gmShoot",
  "hints",
  "hunt",
  "shoot",
  "pick",
  "reveal",
  "final",
  "outro",
] as const;
export type SceneId = (typeof SCENE_IDS)[number];

export type SceneText = { title: string; line: string };
export type Script = Record<SceneId, SceneText> & { cta: string; note: string };

export const SCRIPTS: Record<Locale, Script> = {
  ja: {
    intro: {
      title: "Scene Hunter",
      line: "GM が撮った景色を、ヒントを頼りに探し出す。写真さがしのパーティーゲームです。",
    },
    lobby: {
      title: "みんなを招く",
      line: "GM が部屋を作ったら、番号か QR コードでみんなを招待。登録もアプリもいりません。",
    },
    gmShoot: { title: "お題を撮る", line: "GM は、みんなに見せずにお題の景色をこっそり撮ります。" },
    hints: {
      title: "AI がヒントを作る",
      line: "写真から AI が 5 つのヒントを作ります。下に行くほど、くわしいヒントです。",
    },
    hunt: {
      title: "探して撮る",
      line: "制限時間は 3 分。ヒントは 30 秒ごとに 1 つずつ届きます。",
    },
    shoot: {
      title: "見つけたらパシャリ",
      line: "同じ景色を見つけたら撮って提出。出し直しは 2 回まで、1 回 100 点減ります。",
    },
    pick: {
      title: "近い順に選ぶ",
      line: "GM はお題に近い写真を、近い順に最大 3 枚選びます。",
    },
    reveal: {
      title: "点数が決まる",
      line: "順位の点に、速さの倍率をかけて点数が決まります。続けて選ばれると連続ボーナス！",
    },
    final: { title: "優勝を決める", line: "ラウンドを重ねて、合計点がいちばん高い人が優勝です。" },
    outro: {
      title: "さあ、景色をさがしに行こう",
      line: "スマホのブラウザだけで、今すぐ遊べます。",
    },
    cta: "今すぐ遊ぶ",
    note: "登録なし、無料、ブラウザだけで遊べます",
  },
  en: {
    intro: {
      title: "Scene Hunter",
      line: "The Game Master shoots a scene. Everyone else hunts it down from AI hints. A photo hunt party game.",
    },
    lobby: {
      title: "Invite everyone",
      line: "The GM opens a room and shares the number or QR code. No sign-up, no app.",
    },
    gmShoot: {
      title: "Shoot the topic",
      line: "The GM secretly takes a photo of the topic scene.",
    },
    hints: {
      title: "AI makes hints",
      line: "AI turns the photo into five hints. The lower the hint, the more specific it gets.",
    },
    hunt: {
      title: "Hunt and shoot",
      line: "You have three minutes. A new hint arrives every thirty seconds.",
    },
    shoot: {
      title: "Found it? Snap!",
      line: "Spot the same scene, shoot it and submit. You can resubmit twice, for minus 100 points each.",
    },
    pick: {
      title: "Pick the closest",
      line: "The GM picks up to three photos, closest to the topic first.",
    },
    reveal: {
      title: "Score points",
      line: "Rank points times a speed multiplier. Get picked in a row for a streak bonus!",
    },
    final: {
      title: "Crown the winner",
      line: "Play several rounds. The highest total score wins.",
    },
    outro: {
      title: "Ready? Go hunt some scenes",
      line: "All you need is a phone browser. Play right now.",
    },
    cta: "Play now",
    note: "No sign-up, free, right in your browser",
  },
  "zh-Hans": {
    intro: {
      title: "Scene Hunter",
      line: "根据 AI 提示，找出 GM 拍下的景色。一款找照片的聚会游戏。",
    },
    lobby: {
      title: "邀请大家",
      line: "GM 建好房间后，用房间号或二维码邀请大家。无需注册，也不用装应用。",
    },
    gmShoot: { title: "拍摄题目", line: "GM 不让任何人看到，悄悄拍下作为题目的景色。" },
    hints: {
      title: "AI 生成提示",
      line: "AI 根据照片生成 5 条提示，越往下越具体。",
    },
    hunt: {
      title: "寻找并拍摄",
      line: "限时 3 分钟，每 30 秒送来一条新提示。",
    },
    shoot: {
      title: "找到就拍",
      line: "找到同样的景色就拍下提交。最多可重新提交 2 次，每次扣 100 分。",
    },
    pick: {
      title: "按接近程度选出",
      line: "GM 按接近程度，最多选出 3 张最像题目的照片。",
    },
    reveal: {
      title: "计算得分",
      line: "名次分乘以速度倍率就是得分。连续被选中还有连续奖励！",
    },
    final: { title: "决出冠军", line: "进行几轮后，总分最高的人获胜。" },
    outro: { title: "出发吧，去寻找景色", line: "只要有手机浏览器，现在就能玩。" },
    cta: "马上开玩",
    note: "无需注册，免费，用浏览器就能玩",
  },
  "zh-Hant": {
    intro: {
      title: "Scene Hunter",
      line: "依照 AI 提示，找出 GM 拍下的景色。一款找照片的派對遊戲。",
    },
    lobby: {
      title: "邀請大家",
      line: "GM 建立房間後，用房間號碼或 QR 碼邀請大家。免註冊，也不用裝 App。",
    },
    gmShoot: { title: "拍攝題目", line: "GM 不讓任何人看到，偷偷拍下當作題目的景色。" },
    hints: {
      title: "AI 生成提示",
      line: "AI 根據照片生成 5 條提示，越往下越具體。",
    },
    hunt: {
      title: "尋找並拍攝",
      line: "限時 3 分鐘，每 30 秒送來一條新提示。",
    },
    shoot: {
      title: "找到就拍",
      line: "找到同樣的景色就拍下提交。最多可重新提交 2 次，每次扣 100 分。",
    },
    pick: {
      title: "依接近程度選出",
      line: "GM 依接近程度，最多選出 3 張最像題目的照片。",
    },
    reveal: {
      title: "計算得分",
      line: "名次分乘上速度倍率就是得分。連續被選中還有連續獎勵！",
    },
    final: { title: "決出冠軍", line: "玩上幾輪後，總分最高的人獲勝。" },
    outro: { title: "出發吧，去尋找景色", line: "只要有手機瀏覽器，現在就能玩。" },
    cta: "馬上開玩",
    note: "免註冊、免費，用瀏覽器就能玩",
  },
  ko: {
    intro: {
      title: "Scene Hunter",
      line: "GM이 찍은 풍경을 AI 힌트만 보고 찾아내는 사진 찾기 파티 게임이에요.",
    },
    lobby: {
      title: "모두 초대하기",
      line: "GM이 방을 만들면 방 번호나 QR 코드로 모두를 초대해요. 가입도 앱도 필요 없어요.",
    },
    gmShoot: {
      title: "주제 찍기",
      line: "GM은 아무에게도 보여 주지 않고 주제가 될 풍경을 몰래 찍어요.",
    },
    hints: {
      title: "AI가 힌트 생성",
      line: "AI가 사진으로 힌트 5개를 만들어요. 아래로 갈수록 자세해져요.",
    },
    hunt: {
      title: "찾아서 찍기",
      line: "제한 시간은 3분. 힌트는 30초마다 하나씩 도착해요.",
    },
    shoot: {
      title: "찾으면 찰칵",
      line: "같은 풍경을 찾으면 찍어서 제출해요. 다시 내기는 2번까지, 한 번에 100점이 줄어요.",
    },
    pick: {
      title: "가까운 순서로 고르기",
      line: "GM이 주제와 가까운 사진을 가까운 순서로 최대 3장 골라요.",
    },
    reveal: {
      title: "점수 계산",
      line: "순위 점수에 속도 배율을 곱해 점수가 정해져요. 연속으로 뽑히면 연속 보너스!",
    },
    final: {
      title: "우승자 결정",
      line: "여러 라운드를 하고, 합계 점수가 가장 높은 사람이 우승이에요.",
    },
    outro: {
      title: "자, 풍경을 찾으러 가요",
      line: "휴대폰 브라우저만 있으면 지금 바로 할 수 있어요.",
    },
    cta: "지금 바로 플레이",
    note: "가입 없이, 무료로, 브라우저만 있으면 돼요",
  },
  es: {
    intro: {
      title: "Scene Hunter",
      line: "Encuentra la escena que fotografió el GM con pistas de la IA. Un juego de fiesta de buscar fotos.",
    },
    lobby: {
      title: "Invita a todos",
      line: "El GM crea una sala y comparte el número o el código QR. Sin registro y sin app.",
    },
    gmShoot: {
      title: "Foto del tema",
      line: "El GM toma en secreto la foto de la escena del tema.",
    },
    hints: {
      title: "La IA crea pistas",
      line: "La IA convierte la foto en cinco pistas. Cuanto más abajo, más concreta es la pista.",
    },
    hunt: {
      title: "Busca y dispara",
      line: "Tienes tres minutos. Cada treinta segundos llega una pista nueva.",
    },
    shoot: {
      title: "¿La encontraste? ¡Foto!",
      line: "Encuentra la misma escena, fotografíala y envíala. Puedes reenviar dos veces, con 100 puntos menos cada vez.",
    },
    pick: {
      title: "Elige las más parecidas",
      line: "El GM elige hasta tres fotos, de la más parecida al tema a la menos.",
    },
    reveal: {
      title: "Suma puntos",
      line: "Los puntos del puesto se multiplican por la rapidez. ¡Si te eligen seguido, bonus por racha!",
    },
    final: {
      title: "Corona al ganador",
      line: "Juega varias rondas. Gana quien tenga más puntos en total.",
    },
    outro: {
      title: "¿Listos? A buscar escenas",
      line: "Solo necesitas el navegador del móvil. Juega ya.",
    },
    cta: "Jugar ahora",
    note: "Sin registro, gratis y en el navegador",
  },
  fr: {
    intro: {
      title: "Scene Hunter",
      line: "Retrouvez la scène photographiée par le GM grâce aux indices de l’IA. Un jeu d’ambiance de chasse aux photos.",
    },
    lobby: {
      title: "Invitez tout le monde",
      line: "Le GM crée un salon et partage le numéro ou le QR code. Sans inscription, sans appli.",
    },
    gmShoot: {
      title: "Photo du sujet",
      line: "Le GM photographie en secret la scène qui servira de sujet.",
    },
    hints: {
      title: "L’IA crée les indices",
      line: "L’IA tire cinq indices de la photo. Plus on descend, plus ils sont précis.",
    },
    hunt: {
      title: "Cherchez et photographiez",
      line: "Vous avez trois minutes. Un nouvel indice arrive toutes les trente secondes.",
    },
    shoot: {
      title: "Trouvé ? Clic !",
      line: "Repérez la même scène, photographiez-la et envoyez-la. Deux renvois possibles, à moins 100 points chacun.",
    },
    pick: {
      title: "Choisir les plus proches",
      line: "Le GM choisit jusqu’à trois photos, de la plus proche du sujet à la moins proche.",
    },
    reveal: {
      title: "Marquer des points",
      line: "Les points du classement sont multipliés selon la rapidité. Choisi plusieurs fois de suite ? Bonus de série !",
    },
    final: {
      title: "Couronner le gagnant",
      line: "Après plusieurs manches, le meilleur total l’emporte.",
    },
    outro: {
      title: "Prêts ? Partez à la chasse aux scènes",
      line: "Il suffit du navigateur de votre téléphone. Jouez tout de suite.",
    },
    cta: "Jouer maintenant",
    note: "Sans inscription, gratuit, dans le navigateur",
  },
  de: {
    intro: {
      title: "Scene Hunter",
      line: "Finde mit KI-Hinweisen die Szene, die der GM fotografiert hat. Ein Foto-Suchspiel für Gruppen.",
    },
    lobby: {
      title: "Alle einladen",
      line: "Der GM eröffnet einen Raum und teilt Nummer oder QR-Code. Ohne Anmeldung, ohne App.",
    },
    gmShoot: {
      title: "Aufgabe fotografieren",
      line: "Der GM fotografiert heimlich die Szene, die gesucht werden soll.",
    },
    hints: {
      title: "Die KI macht Hinweise",
      line: "Die KI macht aus dem Foto fünf Hinweise. Je weiter unten, desto genauer.",
    },
    hunt: {
      title: "Suchen und fotografieren",
      line: "Ihr habt drei Minuten. Alle dreißig Sekunden kommt ein neuer Hinweis.",
    },
    shoot: {
      title: "Gefunden? Klick!",
      line: "Finde dieselbe Szene, fotografiere sie und reiche sie ein. Zweimal neu einreichen geht, für je 100 Punkte Abzug.",
    },
    pick: {
      title: "Die ähnlichsten wählen",
      line: "Der GM wählt bis zu drei Fotos, das ähnlichste zuerst.",
    },
    reveal: {
      title: "Punkte erhalten",
      line: "Platzpunkte mal Tempo-Faktor ergeben die Punkte. Mehrmals hintereinander gewählt? Serienbonus!",
    },
    final: {
      title: "Sieger küren",
      line: "Nach mehreren Runden gewinnt die höchste Gesamtpunktzahl.",
    },
    outro: {
      title: "Bereit? Ab auf Szenenjagd",
      line: "Du brauchst nur den Browser deines Handys. Spiel gleich los.",
    },
    cta: "Jetzt spielen",
    note: "Ohne Anmeldung, kostenlos, direkt im Browser",
  },
  "pt-BR": {
    intro: {
      title: "Scene Hunter",
      line: "Encontre a cena que o GM fotografou usando dicas da IA. Um jogo de festa de caça às fotos.",
    },
    lobby: {
      title: "Chame todo mundo",
      line: "O GM cria uma sala e compartilha o número ou o QR code. Sem cadastro e sem app.",
    },
    gmShoot: { title: "Foto do tema", line: "O GM fotografa em segredo a cena que será o tema." },
    hints: {
      title: "A IA cria dicas",
      line: "A IA transforma a foto em cinco dicas. Quanto mais abaixo, mais específica.",
    },
    hunt: {
      title: "Procure e fotografe",
      line: "Vocês têm três minutos. Uma nova dica chega a cada trinta segundos.",
    },
    shoot: {
      title: "Achou? Clique!",
      line: "Ache a mesma cena, fotografe e envie. Dá para reenviar duas vezes, com 100 pontos a menos cada.",
    },
    pick: {
      title: "Escolha as mais parecidas",
      line: "O GM escolhe até três fotos, da mais parecida com o tema para a menos.",
    },
    reveal: {
      title: "Marque pontos",
      line: "Os pontos da posição são multiplicados pela rapidez. Escolhido em sequência? Bônus de sequência!",
    },
    final: {
      title: "Coroe o vencedor",
      line: "Depois de algumas rodadas, vence quem tiver mais pontos no total.",
    },
    outro: {
      title: "Prontos? Hora de caçar cenas",
      line: "Só precisa do navegador do celular. Jogue agora.",
    },
    cta: "Jogar agora",
    note: "Sem cadastro, grátis e no navegador",
  },
  id: {
    intro: {
      title: "Scene Hunter",
      line: "Temukan pemandangan yang dipotret GM dengan petunjuk dari AI. Gim pesta berburu foto.",
    },
    lobby: {
      title: "Ajak semua orang",
      line: "GM membuat ruang, lalu membagikan nomor atau kode QR. Tanpa daftar, tanpa aplikasi.",
    },
    gmShoot: { title: "Potret tema", line: "GM diam-diam memotret pemandangan yang jadi tema." },
    hints: {
      title: "AI membuat petunjuk",
      line: "AI membuat lima petunjuk dari foto itu. Makin ke bawah, makin rinci.",
    },
    hunt: {
      title: "Cari dan potret",
      line: "Waktunya tiga menit. Petunjuk baru datang setiap tiga puluh detik.",
    },
    shoot: {
      title: "Ketemu? Jepret!",
      line: "Temukan pemandangan yang sama, potret, lalu kirim. Boleh kirim ulang dua kali, masing-masing minus 100 poin.",
    },
    pick: {
      title: "Pilih yang paling mirip",
      line: "GM memilih paling banyak tiga foto, dari yang paling mirip dengan tema.",
    },
    reveal: {
      title: "Dapat poin",
      line: "Poin peringkat dikali pengali kecepatan. Terpilih berturut-turut? Bonus beruntun!",
    },
    final: {
      title: "Tentukan juara",
      line: "Main beberapa ronde. Yang total poinnya tertinggi jadi juara.",
    },
    outro: {
      title: "Siap? Ayo berburu pemandangan",
      line: "Cukup pakai browser di ponsel. Main sekarang juga.",
    },
    cta: "Main sekarang",
    note: "Tanpa daftar, gratis, cukup lewat browser",
  },
  vi: {
    intro: {
      title: "Scene Hunter",
      line: "Dựa vào gợi ý của AI để tìm ra khung cảnh mà quản trò đã chụp. Trò chơi săn ảnh cho cả nhóm.",
    },
    lobby: {
      title: "Mời mọi người",
      line: "Quản trò tạo phòng rồi chia sẻ số phòng hoặc mã QR. Không cần đăng ký, không cần ứng dụng.",
    },
    gmShoot: {
      title: "Chụp đề",
      line: "Quản trò lặng lẽ chụp khung cảnh làm đề, không cho ai xem.",
    },
    hints: {
      title: "AI tạo gợi ý",
      line: "AI tạo năm gợi ý từ bức ảnh. Càng xuống dưới, gợi ý càng chi tiết.",
    },
    hunt: {
      title: "Tìm và chụp",
      line: "Có ba phút. Cứ ba mươi giây lại có thêm một gợi ý.",
    },
    shoot: {
      title: "Thấy rồi? Chụp!",
      line: "Tìm đúng khung cảnh đó, chụp và nộp. Được nộp lại tối đa hai lần, mỗi lần trừ 100 điểm.",
    },
    pick: {
      title: "Chọn ảnh giống nhất",
      line: "Quản trò chọn tối đa ba ảnh, theo thứ tự giống đề nhất.",
    },
    reveal: {
      title: "Tính điểm",
      line: "Điểm thứ hạng nhân với hệ số tốc độ. Được chọn liên tiếp còn có thưởng chuỗi!",
    },
    final: {
      title: "Tìm ra người thắng",
      line: "Chơi vài vòng, ai có tổng điểm cao nhất sẽ thắng.",
    },
    outro: {
      title: "Sẵn sàng chưa? Đi săn cảnh thôi",
      line: "Chỉ cần trình duyệt trên điện thoại. Chơi ngay thôi.",
    },
    cta: "Chơi ngay",
    note: "Không cần đăng ký, miễn phí, chơi ngay trên trình duyệt",
  },
};
