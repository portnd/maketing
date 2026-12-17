-- Validates the constraints 0061 added NOT VALID. VALIDATE takes only a SHARE UPDATE EXCLUSIVE
-- lock, so reads and writes continue meanwhile.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '300s';

ALTER TABLE content.items VALIDATE CONSTRAINT items_team_passed_by_fk;
ALTER TABLE content.items VALIDATE CONSTRAINT items_team_pass_complete;
ALTER TABLE content.items VALIDATE CONSTRAINT items_decision_side_valid;
ALTER TABLE content.items VALIDATE CONSTRAINT items_client_decides_after_team;
ALTER TABLE content.items VALIDATE CONSTRAINT items_format_valid;
ALTER TABLE content.items VALIDATE CONSTRAINT items_channel_valid;
ALTER TABLE content.items VALIDATE CONSTRAINT items_format_fits_channel;
ALTER TABLE content.items VALIDATE CONSTRAINT items_body_length;
ALTER TABLE content.items VALIDATE CONSTRAINT items_status_valid;
ALTER TABLE content.items VALIDATE CONSTRAINT items_review_complete;
ALTER TABLE content.item_media VALIDATE CONSTRAINT item_media_position_valid;
ALTER TABLE content.media_reviews VALIDATE CONSTRAINT media_reviews_asset_count;
