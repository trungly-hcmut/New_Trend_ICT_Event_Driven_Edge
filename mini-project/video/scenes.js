// Kịch bản 9 cảnh cho video demo không tiếng (3–4 phút).
// Thời lượng mỗi câu được tính tự động bằng `say -v Linh` + 0,35 s để căn giờ (không ghép tiếng).

export const SCENES = [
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
        text: "Ở tầng Edge, Cloudflare Worker gọi Durable Object theo từng tài khoản để chấm điểm và quyết định ngay bên trong request HTTP, chỉ trong vài mili-giây.",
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
        text: "Trong bảng giao dịch bị cảnh báo gần nhất, tầng Edge phát hiện trong vài mili-giây, tầng Stream mất khoảng một đến hai giây qua Queue, còn cột Batch vẫn đang chờ chu kỳ.",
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
        text: "Cả ba luật cố định đều bỏ sót ca này, nhưng mô hình hồi quy logistic kết hợp đồng thời tỉ lệ số tiền, mật độ sáu mươi giây và khoảng cách thời gian đã bắt được và đẩy nhãn mô hình ML lên luồng cảnh báo.",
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
        text: "Tổng hợp thực nghiệm chính thức trên Cloudflare với ba seed độc lập cho thấy cả ba tầng đạt độ chính xác và độ phủ tương đương nhau, nhưng thời gian phát hiện chênh lệch nhiều bậc độ lớn.",
        do: { mode: "results", action: "loadResults" },
      },
      {
        id: "s08-2",
        text: "Chi phí kiểm tra inline bằng Durable Object chỉ cộng thêm vài chục mili-giây ở trung vị, trong khi đo đa vùng qua Globalping cho thấy đặt state tại biên giảm độ trễ rõ rệt ở các khu vực xa trung tâm APAC.",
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

export const ALL_LINES = SCENES.flatMap((s) => s.lines);
