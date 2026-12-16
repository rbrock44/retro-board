-- On a card, 👍 is now the card's like. Turn each 👍 reaction on a card into a like (people who already liked it keep
-- one), then drop those reactions. Boards whose team switched likes off keep their 👍 reactions as they were.
INSERT INTO "votes" ("board_id", "card_id", "user_id", "count")
SELECT r."board_id", r."target_id", r."user_id", 1
FROM "reactions" r
JOIN "boards" b ON b."id" = r."board_id"
JOIN "cards" c ON c."id" = r."target_id"
WHERE r."target_type" = 'card' AND r."emoji" = '👍'
  AND NOT (COALESCE(b."settings"->'featuresOff', '[]'::jsonb) ? 'likes')
ON CONFLICT DO NOTHING;--> statement-breakpoint
DELETE FROM "reactions" r
USING "boards" b
WHERE b."id" = r."board_id" AND r."target_type" = 'card' AND r."emoji" = '👍'
  AND NOT (COALESCE(b."settings"->'featuresOff', '[]'::jsonb) ? 'likes');
