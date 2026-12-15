# Khám phá món ăn và Bếp AI

## Luồng sử dụng

- Tab **Món ăn**: tìm theo tên món tiếng Anh qua TheMealDB, lọc theo quốc gia, món yêu thích và các món AI đã chọn. Tìm kiếm không yêu cầu tồn kho.
- **Bếp AI**: hội thoại tiếng Việt có ngữ cảnh, tên hiển thị, gợi ý câu hỏi, chọn gửi tồn kho mới hoặc trò chuyện tự do. Lịch sử tối đa 50 trao đổi gần nhất được tải vào giao diện; Gemini nhận tối đa 8 trao đổi gần nhất.
- **Chọn món từ tủ lạnh**: yêu cầu số người và sở thích, Gemini chọn và dịch công thức có nguồn; không tự đoán định lượng còn thiếu. Nếu bản dịch làm thay đổi chữ số, hệ thống thử dịch lại riêng các bước đó một lần. Bước nào vẫn lệch sẽ hiển thị nguyên văn theo nguồn.
- Chi tiết món: nguyên liệu, nguồn tham khảo, thêm phần còn thiếu vào đi chợ, xem từng bước, chế độ nấu và hỏi AI về món đang xem.
- Tin nhắn lỗi giữ mã yêu cầu để gửi lại; trao đổi đã lưu trả kết quả cũ mà không gọi Gemini lần nữa.
- FridgeChef không giới hạn số lượt theo giờ. Hạn mức của Gemini và nguồn công thức vẫn áp dụng.

## Lưu trữ và triển khai

Hồ sơ, công thức, món yêu thích và hội thoại đều lưu trên Supabase. Tin nhắn chỉ có thể đọc/xóa bởi chủ tài khoản; câu trả lời chỉ máy chủ được ghi. Không lưu hội thoại vào bộ nhớ bền vững của thiết bị.

Schema `supabase/schema/ai_conversations.sql` đã được áp dụng cho project hiện tại bằng migration hosted `ai_conversations`. Với project mới, áp dụng các migration cơ sở trước rồi schema này. Edge Function `ai-chef` cần `index.ts`, `_shared/mealdb.js`, `_shared/ingredients.js` và `_shared/chat.js`, bật `verify_jwt=true`.

Secrets cần có: `GEMINI_API_KEY`, `THEMEALDB_API_KEY`. `GEMINI_MODEL` tùy chọn, mặc định `gemini-3.1-flash-lite`. Không đóng gói các secrets vào ứng dụng.

Khi tắt công tắc tồn kho, máy chủ không truy vấn tủ lạnh và loại khỏi ngữ cảnh Gemini các lượt đã đánh dấu dùng tủ. Những tin nhắn trước khi có tính năng đánh dấu và nguyên liệu tự nhập vẫn có thể xuất hiện trong ngữ cảnh. Người dùng có thể xóa hội thoại để bỏ ngữ cảnh cũ.

## Trước khi demo

1. Đăng nhập bằng tài khoản trình diễn. Kiểm tra tủ đã tải và ngày hết hạn trên thiết bị. Tìm thử “chicken” hoặc “pasta” ở tab Món ăn để có công thức trong danh mục.
2. Mở **Gợi ý từ tủ lạnh**. Kiểm tra nguyên liệu còn hạn, chọn 3 người, nhập khẩu vị rồi nhấn **Gợi ý món**. Khi nguồn thiếu số khẩu phần, ứng dụng giữ định lượng gốc.
3. Chọn **Trao đổi thêm với Bếp AI** và xem nội dung trước khi gửi. Khi đổi công tắc chia sẻ sau lỗi mạng, câu hỏi trở về ô soạn để gửi theo lựa chọn mới.
4. Mở hướng dẫn, xem nguồn và đối chiếu nguyên liệu. Kiểm tra lượng dùng trước khi xác nhận hoàn thành vì thao tác này sẽ trừ kho thật.
5. Nếu Gemini lỗi hoặc mất mạng giữa phiên, thẻ **Từ danh mục** chỉ đối chiếu tên nguyên liệu. Cần tải thành công tủ và danh mục trước khi mất mạng. Kết nối lại để đồng bộ thay đổi.

Nếu không đăng nhập được và tên miền dự án không phân giải được, kiểm tra địa chỉ trong `.env` và trạng thái dự án trên Supabase Dashboard trước khi thử AI.

## Kiểm tra

Chạy `npm test`, `npm run check:source` và `npx expo export --platform android`. Các bài kiểm tra mới bao gồm giới hạn dữ liệu gửi Gemini, thứ tự lịch sử, lỗi lưu, retry cùng mã thao tác, tìm món không cần tồn kho và phân quyền hội thoại.

### Đợt kiểm tra ngày 15/12/2026

Đã triển khai `ai-chef` v22 lên Supabase FridgeChef và đối chiếu đủ bốn tệp trên máy chủ với mã trong dự án. Đã chạy 113 bài kiểm thử, kiểm tra biên dịch 59 tệp, kiểm tra kiểu bằng Deno và xuất gói JavaScript cho Android. Các lượt thử trực tuyến dưới đây gọi hàm qua dịch vụ của ứng dụng bằng tài khoản tạm, đã xóa sau khi thử. Chưa chạy toàn bộ kịch bản v22 trên điện thoại thật.

| Tình huống | Kết quả quan sát |
| --- | --- |
| Chưa đăng nhập, tủ trống hoặc chỉ có thực phẩm hết hạn | Từ chối yêu cầu tương ứng. Chat vẫn tính trứng hết hạn trong hôm nay. |
| Gửi lại cùng mã tin nhắn | Nhận cùng câu trả lời và chỉ có một bản ghi. |
| Tắt chia sẻ sau khi hỏi tồn kho | Bếp AI nhắc bật chia sẻ, không đọc lại số lượng trứng từ lượt trước. |
| Gợi ý cho 3 người với 700 g đùi gà, 500 g ức gà, trứng gà, tỏi, gạo và cà chua | Món cơm chiên gà được lưu. Khớp đùi gà, trứng gà và tỏi. Kế hoạch dùng 453,59237 g đùi gà theo nguồn 1 lb. Không ghi trừ kho trong lượt thử. |
| Mở hướng dẫn cơm chiên gà | Đủ 17 bước, không còn bước nguyên văn tiếng Anh, các chữ số khớp nguồn. |
| Tìm bánh xèo miền Tây trên web | Có 3 liên kết nguồn. Mất khoảng 14 giây để tìm và thêm 14 giây để mở hướng dẫn. |

**Kịch bản ngắn cho hội đồng** — Chuẩn bị tủ như trên, chọn 3 người và nhập “Ưu tiên món cơm chiên gà (Chicken Fried Rice), ít cay. Có thể mua thêm nguyên liệu.” Mở món, đối chiếu lượng đùi gà, xem hướng dẫn và thử tắt chia sẻ trong chat. Hai lượt gợi ý trong đợt thử mất khoảng 4,4 giây mỗi lượt. Thời gian và câu trả lời sẽ thay đổi theo dịch vụ. Dành phần tìm web cho lúc còn thời gian. Dùng danh sách nguyên liệu của công thức để kiểm tra lượng cần mua vì phần trò chuyện có thể đề xuất thêm gia vị.

### Kiểm thử trên máy ảo Pixel 8

Dùng Expo Go và tài khoản thử riêng trên Supabase v22. Kiểm tra tủ trống, tủ có 7 thực phẩm trong đó 1 món quá hạn, gợi ý cho 3 người, lưu yêu thích, mở lại món AI chọn, tắt chia sẻ, xem nguồn bánh xèo, thêm 9 món cần mua và kiểm tra tránh thêm trùng. Qua 17 bước nấu, xác nhận dùng 450 g đùi gà và 3 trứng. Sau khi tải lại còn 250 g đùi gà, 3 trứng và 500 g ức gà.

Đã thử lại phiên bị thu hồi, đối chiếu tên nguyên liệu và đồng hồ 1 phút khi tắt thông báo. Máy ảo dừng trong lúc kiểm tra đồng hồ, nên chưa xác nhận cảnh báo hết giờ và giao diện tổng kết mới. Lần kiểm tra cuối đạt 114 bài kiểm thử, biên dịch 60 tệp và kiểm tra kiểu hàm Supabase.
