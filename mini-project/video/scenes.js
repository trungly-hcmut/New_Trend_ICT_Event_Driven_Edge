// Kịch bản 9 cảnh cho video demo (đọc số thật từ results/*.json khi dựng lời thoại, không gõ tay số sai).
// Chữ hiển thị (transcript/SRT) tách với câu gửi TTS qua bảng thay thế PRONUNCIATION.

const DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];

function under1000(n) {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const parts = [];
  if (h > 0) parts.push(`${DIGITS[h]} trăm`);
  if (t > 1) {
    parts.push(`${DIGITS[t]} mươi`);
    if (u === 1) parts.push("mốt");
    else if (u === 5) parts.push("lăm");
    else if (u > 0) parts.push(DIGITS[u]);
  } else if (t === 1) {
    parts.push("mười");
    if (u === 5) parts.push("lăm");
    else if (u > 0) parts.push(DIGITS[u]);
  } else if (u > 0) {
    if (h > 0) parts.push("lẻ");
    parts.push(DIGITS[u]);
  }
  return parts.join(" ");
}

export function numToVi(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return "";
  if (n < 0) return `âm ${numToVi(-n)}`;
  if (n === 0) return "không";
  if (n < 1000) return under1000(n);
  const th = Math.floor(n / 1000);
  const rem = n % 1000;
  return rem === 0 ? `${under1000(th)} nghìn` : `${under1000(th)} nghìn ${rem < 100 ? "không trăm " : ""}${under1000(rem)}`;
}

export function decimalToVi(val, digits = 1) {
  const rounded = Number(val).toFixed(digits);
  const [intPart, fracPart] = rounded.split(".");
  if (!fracPart || Number(fracPart) === 0) return numToVi(Number(intPart));
  const fracWords = fracPart.replace(/0+$/, "").split("").map((d) => DIGITS[Number(d)]).join(" ");
  return `${numToVi(Number(intPart))} phẩy ${fracWords}`;
}

export function msToViWords(ms) {
  if (ms == null || !Number.isFinite(ms)) return "vài chục mi-li giây";
  if (ms < 1000) return `${numToVi(Math.round(ms))} mi-li giây`;
  if (ms < 60_000) return `${decimalToVi(ms / 1000, 1)} giây`;
  return `${decimalToVi(ms / 60_000, 1)} phút`;
}

// Bảng thay thế dành riêng cho TTS (chữ hiển thị giữ nguyên). Tên tầng Edge/Stream/Batch giữ nguyên tiếng Anh.
export const PRONUNCIATION = [
  [/\bTTD\b/g, "thời gian phát hiện"],
  [/\bD1\b/g, "Đê một"],
  [/\bOTP\b/g, "Ô Tê Pê"],
  [/\bPoP\b/g, "điểm biên"],
  [/\bML\b/g, "mô hình máy học"],
  [/\bALLOW\b/g, "cho phép"],
  [/\bFLAG\b/g, "cảnh báo"],
  [/\bBLOCK\b/g, "chặn"],
  [/\bAPAC\b/g, "châu Á Thái Bình Dương"],
  [/\bServer-Timing\b/g, "Server Timing"],
];

export function toTtsText(displayText) {
  let out = displayText;
  for (const [re, rep] of PRONUNCIATION) {
    out = out.replace(re, rep);
  }
  return out;
}

export function buildScenes({ metrics = null, inline = null, gp = null } = {}) {
  const edgeTxMs = metrics?.tiers?.edge?.ttdTx?.median ?? null;
  const streamTxMs = metrics?.tiers?.stream?.ttdTx?.median ?? null;
  const batchTxMs = metrics?.tiers?.batch?.ttdTx?.median ?? null;
  const warmDoMs = inline?.serverTimingDo?.median ?? metrics?.inlineCost?.serverTimingDo?.median ?? null;
  const coldDoMs = inline?.coldStart?.serverTimingDo?.median ?? metrics?.inlineCost?.coldStart?.serverTimingDo?.median ?? null;
  const ctOnly = metrics?.tiers?.edge?.cardTesting?.mlOnlyCases ?? null;
  const ctTotal = metrics?.tiers?.edge?.cardTesting?.totalCases ?? null;

  // Tìm vùng xa APAC có lợi ích lớn nhất từ Globalping ghép cặp (nếu có)
  let gpSentence = "đo ghép cặp đa vùng qua Globalping cho thấy đặt state tại biên giảm rõ thời gian gọi Durable Object ở các khu vực xa trung tâm APAC.";
  if (gp?.regions?.length) {
    const remote = gp.regions.filter((r) => ["DE", "US", "BR"].includes(r.region) && r.pairedDiff?.doMs?.median != null);
    if (remote.length) {
      remote.sort((a, b) => b.pairedDiff.doMs.median - a.pairedDiff.doMs.median);
      const top = remote[0];
      const regionName = { DE: "Đức", US: "Mỹ", BR: "Brazil" }[top.region] ?? top.region;
      const diffMs = Math.round(top.pairedDiff.doMs.median);
      if (diffMs > 10) {
        gpSentence = `đo ghép cặp cùng probe trên sáu vùng qua Globalping cho thấy đặt state tại biên giảm tới ${numToVi(diffMs)} mi-li giây ở khu vực ${regionName} so với đặt tập trung tại APAC.`;
      }
    }
  }

  const edgeSpoken = edgeTxMs != null ? `khoảng ${msToViWords(edgeTxMs)}` : "vài chục mi-li giây";
  const streamSpoken = streamTxMs != null ? `khoảng ${msToViWords(streamTxMs)}` : "vài giây";
  const batchSpoken = batchTxMs != null ? `khoảng ${msToViWords(batchTxMs)}` : "vài phút";
  const warmSpoken = warmDoMs != null ? `chỉ ${msToViWords(warmDoMs)}` : "chỉ hơn mười mi-li giây";
  const coldSpoken = coldDoMs != null ? `, trong khi lần khởi tạo đầu tiên mất khoảng ${msToViWords(coldDoMs)}` : "";
  const ctSpoken = ctOnly != null && ctTotal != null
    ? `Riêng kịch bản thử thẻ có ${numToVi(ctOnly)} trên ${numToVi(ctTotal)} vụ chỉ mô hình phát hiện được.`
    : "";

  const scenes = [
    {
      id: "01-intro",
      title: "Mở đầu",
      lines: [
        {
          id: "s01-1",
          text: "Xin chào thầy và các bạn. Hôm nay nhóm trình bày hệ thống phát hiện giao dịch đáng ngờ ngay tại biên mạng.",
          do: { mode: "title", title: { kicker: "MINI PROJECT · XU THẾ MỚI TRONG LĨNH VỰC CNTT", heading: "Phát hiện giao dịch đáng ngờ tại Edge", sub: "Cùng một bộ luật và mô hình bất thường chạy trên 3 tầng xử lý: Edge, Stream và Batch", highlight: null } },
        },
        {
          id: "s01-2",
          text: "Bài toán đặt ra là phát hiện gian lận càng sớm càng tốt, thậm chí trước khi tiền rời tài khoản, đồng thời đo lường công bằng giữa ba tầng xử lý bằng cùng một bộ luật dùng chung.",
          do: { mode: "title", title: { highlight: "all" } },
        },
      ],
    },
    {
      id: "02-arch",
      title: "Kiến trúc 3 tầng",
      lines: [
        {
          id: "s02-1",
          text: "Ở tầng Edge, Cloudflare Worker gọi Durable Object theo từng tài khoản để chấm điểm và quyết định ngay bên trong request HTTP, chỉ trong vài chục mi-li giây.",
          do: { mode: "title", title: { kicker: "KIẾN TRÚC HỆ THỐNG · 3 TẦNG XỬ LÝ", heading: "Cùng một bộ luật — ba thời điểm phát hiện", sub: "Worker + Durable Object → Queue Consumer → Cron Batch Replay", highlight: "edge" } },
        },
        {
          id: "s02-2",
          text: "Sau khi trả lời người dùng, sự kiện đi qua Cloudflare Queue tới tầng Stream, nơi consumer lưu vào D1 và dựng lại lịch sử để chạy lại đúng bộ luật đó.",
          do: { mode: "title", title: { highlight: "stream" } },
        },
        {
          id: "s02-3",
          text: "Cuối cùng, tầng Batch chạy định kỳ bằng cron mỗi năm phút với watermark mười giây, quét lại toàn bộ cửa sổ giao dịch trong D1 để đối chiếu.",
          do: { mode: "title", title: { highlight: "batch" } },
        },
      ],
    },
    {
      id: "03-normal",
      title: "Giao dịch bình thường",
      lines: [
        {
          id: "s03-1",
          text: "Bây giờ chúng ta quan sát hệ thống đang chạy thật trên Cloudflare. Bên phải là simulator phát lưu lượng nền, bên trái là ví điện tử của tài khoản An.",
          do: { mode: "phone", action: "startDemoSim" },
        },
        {
          id: "s03-2",
          text: "An chuyển hai trăm nghìn đồng cho Mẹ. Giao dịch được chấp nhận ngay với trạng thái ALLOW, response trả về thời gian phản hồi và mã PoP xử lý.",
          do: { action: "anNormalTx" },
          after: 1.0,
        },
        {
          id: "s03-3",
          text: "Durable Object của An lưu lại lịch sử giao dịch và thiết bị quen ngay tại biên, sẵn sàng kiểm tra các giao dịch kế tiếp.",
        },
      ],
    },
    {
      id: "04-burst",
      title: "Giao dịch dồn dập",
      lines: [
        {
          id: "s04-1",
          text: "Tiếp theo, An bấm chuyển tiền liên tục nhiều lần trong vài giây để mô phỏng tấn công dồn dập.",
          do: { mode: "phone", action: "anBurst" },
        },
        {
          id: "s04-2",
          text: "Ngay tại giao dịch thứ sáu trong vòng một phút, tầng Edge lập tức trả về trạng thái FLAG và yêu cầu xác minh OTP ngay trong response, trước khi tiền được chuyển đi.",
          after: 1.2,
        },
      ],
    },
    {
      id: "05-takeover",
      title: "Chiếm đoạt tài khoản",
      lines: [
        {
          id: "s05-1",
          text: "Chuyển sang kịch bản chiếm đoạt tài khoản. Tài khoản Bình đã có lịch sử giao dịch ổn định trước đó.",
          do: { mode: "split" },
        },
        {
          id: "s05-2",
          text: "Kẻ gian đăng nhập trên một điện thoại mới, chọn người nhận là Người lạ và chuyển hai mươi triệu đồng.",
          do: { action: "binhTakeover" },
          after: 1.0,
        },
        {
          id: "s05-3",
          text: "Hai luật thiết bị lạ và số tiền bất thường cùng kích hoạt. Tầng Edge lập tức chặn đứng giao dịch với trạng thái BLOCK, đồng thời cảnh báo xuất hiện trên dashboard bên phải.",
          after: 1.2,
        },
      ],
    },
    {
      id: "06-tiers",
      title: "So sánh 3 tầng",
      lines: [
        {
          id: "s06-1",
          text: "Mở toàn màn hình dashboard để so sánh trực tiếp ba tầng trên cùng một giao dịch.",
          do: { mode: "dash", spotlight: { x: 20, y: 245, w: 1035, h: 325 } },
        },
        {
          id: "s06-2",
          text: "Trong bảng giao dịch bị cảnh báo gần nhất, tầng Edge phát hiện chỉ trong vài chục mi-li giây, tầng Stream mất vài giây qua Queue, còn cột Batch vẫn đang chờ chu kỳ.",
          after: 0.8,
        },
        {
          id: "s06-3",
          text: "Khi kích hoạt quét batch sau ngưỡng watermark, cột Batch lập tức cập nhật cùng tập cảnh báo nhưng trễ hơn rất nhiều so với Edge và Stream.",
          do: { action: "triggerBatch" },
          after: 1.5,
        },
      ],
    },
    {
      id: "07-ml",
      title: "Mô hình ML (card testing)",
      lines: [
        {
          id: "s07-1",
          text: "Một hạn chế của luật cố định là kịch bản thử thẻ, gồm bốn giao dịch nhỏ liên tiếp rồi một giao dịch lớn vừa phải dưới ngưỡng năm lần trên cùng thiết bị quen.",
          do: { mode: "dash", action: "sendCardTesting", spotlight: { x: 1065, y: 245, w: 515, h: 375 } },
        },
        {
          id: "s07-2",
          text: "Cả ba luật cố định đều bỏ sót ca này, nhưng mô hình hồi quy logistic kết hợp đồng thời tỉ lệ số tiền, mật độ sáu mươi giây và khoảng cách thời gian đã bắt được và đẩy nhãn mô hình lên luồng cảnh báo.",
          after: 1.5,
        },
      ],
    },
    {
      id: "08-results",
      title: "Kết quả thực nghiệm",
      lines: [
        {
          id: "s08-1",
          text: `Tổng hợp thực nghiệm chính thức với ba seed độc lập cho thấy trung vị thời gian phát hiện theo giao dịch ở Edge là ${edgeSpoken}, Stream là ${streamSpoken}, còn Batch theo cron là ${batchSpoken}. ${ctSpoken}`.trim(),
          do: { mode: "results", action: "loadResults" },
        },
        {
          id: "s08-2",
          text: `Chi phí kiểm tra inline trên Durable Object đã ấm ${warmSpoken}${coldSpoken}. Ngoài ra, ${gpSentence}`,
          after: 1.2,
        },
      ],
    },
    {
      id: "09-outro",
      title: "Tổng kết",
      lines: [
        {
          id: "s09-1",
          text: "Tóm lại, đưa kiểm tra trạng thái và mô hình nhẹ ra tầng Edge giúp chặn gian lận ngay trong request mà vẫn giữ đường ống Stream và Batch làm lớp đối chiếu bền vững. Cảm ơn thầy và các bạn đã theo dõi.",
          do: { mode: "title", title: { kicker: "TỔNG KẾT · CẢM ƠN ĐÃ THEO DÕI", heading: "Edge · Stream · Batch — Ba lớp bảo vệ bổ trợ nhau", sub: "Chặn tức thì tại Edge · Bền vững ở Stream · Toàn vẹn ở Batch", highlight: "all" } },
          after: 1.5,
        },
      ],
    },
  ];

  return scenes.map((s) => ({
    ...s,
    lines: s.lines.map((l) => ({ ...l, ttsText: l.ttsText ?? toTtsText(l.text) })),
  }));
}

export const SCENES = buildScenes();
export const ALL_LINES = SCENES.flatMap((s) => s.lines);
