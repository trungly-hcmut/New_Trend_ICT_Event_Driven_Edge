// Kịch bản 9 cảnh cho video demo (tổng thời lượng <= 4 phút, đọc số thật từ results/*.json).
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
  [/\bNovaPay\b/g, "Nô-va Pây"],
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

  let gpSentence = "đo ghép cặp đa vùng qua Globalping cho thấy đặt state tại biên giảm rõ thời gian gọi Durable Object ở các khu vực xa trung tâm APAC.";
  if (gp?.regions?.length) {
    const remote = gp.regions.filter((r) => ["DE", "US", "BR"].includes(r.region) && r.pairedDiff?.doMs?.median != null);
    if (remote.length) {
      remote.sort((a, b) => b.pairedDiff.doMs.median - a.pairedDiff.doMs.median);
      const top = remote[0];
      const regionName = { DE: "Đức", US: "Mỹ", BR: "Brazil" }[top.region] ?? top.region;
      const diffMs = Math.round(top.pairedDiff.doMs.median);
      if (diffMs > 10) {
        gpSentence = `đo ghép cặp sáu vùng qua Globalping cho thấy đặt state tại biên giảm tới ${numToVi(diffMs)} mi-li giây ở khu vực ${regionName} so với đặt tập trung tại APAC.`;
      }
    }
  }

  const edgeSpoken = edgeTxMs != null ? `khoảng ${msToViWords(edgeTxMs)}` : "vài chục mi-li giây";
  const streamSpoken = streamTxMs != null ? `khoảng ${msToViWords(streamTxMs)}` : "vài giây";
  const batchSpoken = batchTxMs != null ? `khoảng ${msToViWords(batchTxMs)}` : "vài phút";
  const warmSpoken = warmDoMs != null ? `chỉ ${msToViWords(warmDoMs)}` : "chỉ hơn mười mi-li giây";
  const coldSpoken = coldDoMs != null ? `, trong khi khởi tạo lần đầu mất ${msToViWords(coldDoMs)}` : "";
  const ctSpoken = ctOnly != null && ctTotal != null
    ? `Riêng kịch bản thử thẻ có ${numToVi(ctOnly)} trên ${numToVi(ctTotal)} vụ chỉ mô hình bắt được.`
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
          text: "Mục tiêu là chặn gian lận ngay trước khi tiền rời tài khoản, đồng thời đo lường công bằng giữa ba tầng bằng cùng một bộ luật dùng chung.",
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
          text: "Ở tầng Edge, Cloudflare Worker gọi Durable Object theo từng tài khoản để chấm điểm ngay trong request HTTP, chỉ trong vài chục mi-li giây.",
          do: { mode: "title", title: { kicker: "KIẾN TRÚC HỆ THỐNG · 3 TẦNG XỬ LÝ", heading: "Cùng một bộ luật — ba thời điểm phát hiện", sub: "Worker + Durable Object → Queue Consumer → Cron Batch Replay", highlight: "edge" } },
        },
        {
          id: "s02-2",
          text: "Sau đó sự kiện đi qua Cloudflare Queue tới tầng Stream để lưu D1 và kiểm tra lại, còn tầng Batch chạy cron mỗi năm phút có watermark mười giây để đối chiếu toàn vẹn.",
          do: { mode: "title", title: { highlight: "stream" } },
        },
      ],
    },
    {
      id: "03-normal",
      title: "Đăng nhập & giao dịch bình thường",
      lines: [
        {
          id: "s03-1",
          text: "Bây giờ chúng ta quan sát hệ thống chạy thật trên Cloudflare. Bên trái là ví demo NovaPay, bên phải là simulator đang phát lưu lượng nền.",
          do: { mode: "phone", action: "startDemoSim" },
        },
        {
          id: "s03-2",
          text: "An đăng nhập vào NovaPay trên thiết bị quen thuộc để vào màn hình chính quản lý số dư.",
          do: { action: "anLogin" },
          after: 0.5,
        },
        {
          id: "s03-3",
          text: "An chọn chuyển hai trăm nghìn đồng cho Mẹ, xác nhận giao dịch và được chấp nhận ngay với trạng thái ALLOW.",
          do: { action: "anNormalTx" },
          after: 0.8,
        },
      ],
    },
    {
      id: "04-burst",
      title: "Giao dịch dồn dập (OTP)",
      lines: [
        {
          id: "s04-1",
          text: "Tiếp theo, An thực hiện chuyển tiền liên tục nhiều lần trong vài giây để mô phỏng hành vi dồn dập.",
          do: { mode: "phone", action: "anBurst" },
        },
        {
          id: "s04-2",
          text: "Ngay tại giao dịch thứ sáu trong một phút, tầng Edge trả về FLAG và bật bảng nhập mã OTP sáu số cùng lý do rõ ràng ngay trên ứng dụng.",
          after: 1.0,
        },
      ],
    },
    {
      id: "05-takeover",
      title: "Chiếm đoạt tài khoản",
      lines: [
        {
          id: "s05-1",
          text: "Chuyển sang kịch bản chiếm đoạt tài khoản. Kẻ gian chuyển sang một thiết bị mới rồi đăng nhập vào tài khoản của Bình.",
          do: { mode: "split", action: "binhLoginNewDevice" },
          after: 0.6,
        },
        {
          id: "s05-2",
          text: "Ứng dụng lập tức hiện thông báo đăng nhập từ thiết bị mới. Kẻ gian chọn Người lạ và chuyển hai mươi triệu đồng.",
          do: { action: "binhTakeoverTx" },
          after: 0.6,
        },
        {
          id: "s05-3",
          text: "Luật thiết bị lạ và số tiền bất thường cùng kích hoạt. Tầng Edge chặn đứng giao dịch ngay lập tức và đẩy cảnh báo lên bảng giám sát bên phải.",
          after: 1.0,
        },
      ],
    },
    {
      id: "06-tiers",
      title: "Bảng giám sát 3 tầng",
      lines: [
        {
          id: "s06-1",
          text: "Mở toàn màn hình bảng giám sát với chế độ ẩn lưu lượng nền để theo dõi rõ các giao dịch của An và Bình.",
          do: { mode: "dash", action: "openBinhDetail" },
          after: 0.6,
        },
        {
          id: "s06-2",
          text: "Bấm vào giao dịch hai mươi triệu của Bình để mở bảng chi tiết bên phải, hiển thị dòng thời gian ba tầng, các luật kích hoạt, điểm ML, thiết bị và điểm biên.",
          after: 0.6,
        },
        {
          id: "s06-3",
          text: "Khi chạy quét Batch sau ngưỡng watermark, cột Batch và dòng thời gian lập tức cập nhật cùng tập cảnh báo nhưng trễ hơn rất nhiều so với Edge và Stream.",
          do: { action: "triggerBatch" },
          after: 1.4,
        },
      ],
    },
    {
      id: "07-ml",
      title: "Mô hình ML (card testing)",
      lines: [
        {
          id: "s07-1",
          text: "Với kịch bản thử thẻ gồm bốn giao dịch nhỏ rồi một giao dịch trung bình trên thiết bị quen, cả ba luật cố định đều bỏ sót.",
          do: { mode: "dash", action: "sendCardTesting" },
          after: 0.8,
        },
        {
          id: "s07-2",
          text: "Mô hình hồi quy logistic kết hợp tỉ lệ số tiền, mật độ và khoảng cách thời gian đã phát hiện đúng ca này và hiển thị nhãn mô hình ML ngay trên bảng cảnh báo.",
          do: { action: "openCtDetail" },
          after: 1.2,
        },
      ],
    },
    {
      id: "08-results",
      title: "Kết quả thực nghiệm",
      lines: [
        {
          id: "s08-1",
          text: `Thực nghiệm chính thức với ba seed độc lập cho thấy trung vị thời gian phát hiện theo giao dịch ở Edge là ${edgeSpoken}, Stream là ${streamSpoken}, còn Batch theo cron là ${batchSpoken}. ${ctSpoken}`.trim(),
          do: { mode: "results", action: "loadResults" },
        },
        {
          id: "s08-2",
          text: `Chi phí kiểm tra inline trên Durable Object đã ấm ${warmSpoken}${coldSpoken}. Ngoài ra, ${gpSentence}`,
          after: 1.0,
        },
      ],
    },
    {
      id: "09-outro",
      title: "Tổng kết",
      lines: [
        {
          id: "s09-1",
          text: "Tóm lại, đưa kiểm tra trạng thái và mô hình nhẹ ra tầng Edge giúp chặn gian lận tức thì trong request, kết hợp Stream và Batch làm lớp đối chiếu bền vững. Cảm ơn thầy và các bạn đã theo dõi.",
          do: { mode: "title", title: { kicker: "TỔNG KẾT · CẢM ƠN ĐÃ THEO DÕI", heading: "Edge · Stream · Batch — Ba lớp bảo vệ bổ trợ nhau", sub: "Chặn tức thì tại Edge · Bền vững ở Stream · Toàn vẹn ở Batch", highlight: "all" } },
          after: 1.2,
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
