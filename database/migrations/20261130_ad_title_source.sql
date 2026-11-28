ALTER TABLE `ad`
    ADD COLUMN `title` VARCHAR(180) NOT NULL DEFAULT '';

ALTER TABLE `ad`
    ADD COLUMN `adSource` VARCHAR(80) NOT NULL DEFAULT 'Other';

UPDATE `ad`
SET `adSource` = CASE
    WHEN LOWER(`link`) LIKE '%facebook.com%' OR LOWER(`link`) LIKE '%fb.com%' OR LOWER(`link`) LIKE '%fb.watch%' OR LOWER(`link`) LIKE '%fb.me%' THEN 'Facebook'
    WHEN LOWER(`link`) LIKE '%instagram.com%' THEN 'Instagram'
    WHEN LOWER(`link`) LIKE '%tiktok.com%' THEN 'TikTok'
    WHEN LOWER(`link`) LIKE '%youtube.com%' OR LOWER(`link`) LIKE '%youtu.be%' THEN 'YouTube'
    WHEN LOWER(`link`) LIKE '%google.com%' OR LOWER(`link`) LIKE '%googleadservices.com%' OR LOWER(`link`) LIKE '%doubleclick.net%' THEN 'Google'
    WHEN LOWER(`link`) LIKE '%snapchat.com%' THEN 'Snapchat'
    WHEN LOWER(`link`) LIKE '%linkedin.com%' THEN 'LinkedIn'
    WHEN LOWER(`link`) LIKE '%x.com%' OR LOWER(`link`) LIKE '%twitter.com%' THEN 'X'
    WHEN LOWER(`link`) LIKE '%threads.net%' THEN 'Threads'
    WHEN LOWER(`link`) LIKE '%pinterest.com%' THEN 'Pinterest'
    WHEN LOWER(`link`) LIKE '%reddit.com%' THEN 'Reddit'
    WHEN LOWER(`link`) LIKE '%telegram.org%' OR LOWER(`link`) LIKE '%t.me%' THEN 'Telegram'
    WHEN LOWER(`link`) LIKE '%whatsapp.com%' OR LOWER(`link`) LIKE '%wa.me%' THEN 'WhatsApp'
    WHEN LOWER(`link`) LIKE '%twitch.tv%' THEN 'Twitch'
    ELSE 'Other'
END;

UPDATE `ad`
SET `title` = CONCAT(`adSource`, ' Ad')
WHERE `title` = '';
