---
name: film-pipeline
description: Tam bölüm kalite zinciri — yönetmen → storyboard → görüntü denetçisi → kurgu sırasıyla tüm uzmanları çalıştırıp birleşik rapor üretir
argument-hint: "[bölüm no veya 'son üretim']"
---

LuxReel bölüm kalite zincirini orkestre et. Her aşama uzman subagent'ın çıktısını bir sonrakine girdi yapar — uzmanlar birbirlerinin işini çapraz kontrol eder:

1. **Sahne planı (film-director):** `/film-director` ile bölümün `episode.json`'ını denetlet. "REVİZYON" çıkarsa düzeltme listesini not et ve zincire devam et (üretimi durdurma, raporla).
2. **Karakter tutarlılığı (storyboard-artist):** `/storyboard-artist` ile keyframe'leri görsel denetlet. Yönetmenin işaretlediği sahneleri göreve ekle. "YENİDEN ÜRET" listesi çıkarsa kaydet.
3. **Video kalitesi (video-quality-inspector):** Her `ai<N>.mp4` klibi için `/video-quality-inspector` çalıştır — storyboard'un işaretlediği sahneleri öncelikle denetlet.
4. **Kurgu (cinematic-editor):** Final MP4 için `/cinematic-editor` çalıştır — önceki aşamaların bulgularını göreve ekle.
5. **Birleşik rapor:** 4 uzmanın kararını tek tabloda özetle:
   - Sahne bazlı sorunlar (hangi uzman buldu)
   - Kritik hatalar vs kozmetik sorunlar
   - Net karar: "BÖLÜM YAYINA HAZIR" / "Sahne <n> yeniden üretilmeli" / "Sistemsel düzeltme gerekli (pipeline-engineer'a ilet)"
6. Sistemsel kök neden varsa `/ai-pipeline-engineer`'a devretme önerisini belirt — kullanıcı onaylamadan kod değişikliği başlatma.

Kullanıcı bölüm belirtmediyse `data/history.json` en son üretimi seç. Zaman kazanmak için bağımsız denetimleri (storyboard ve video-inspector) paralel background subagent olarak da başlatabilirsin.
