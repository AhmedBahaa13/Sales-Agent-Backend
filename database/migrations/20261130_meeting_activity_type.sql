ALTER TABLE `visit`
    ADD COLUMN `activityType` VARCHAR(20) NOT NULL DEFAULT 'VISIT';

CREATE INDEX `visit_sales_activity_status_started_idx`
    ON `visit` (`salesId`, `activityType`, `status`, `startedAt`);
