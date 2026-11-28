-- Link Indirect visits to the Company record from the user's Orientations.
-- Existing rows retain their ClientSource relationship and are not rewritten.
ALTER TABLE `visit` MODIFY COLUMN `clientSourceId` VARCHAR(191) NULL;
ALTER TABLE `visit` ADD COLUMN `companyId` VARCHAR(191) NULL AFTER `clientSourceId`;
ALTER TABLE `visit` ADD CONSTRAINT `visit_companyId_fkey`
  FOREIGN KEY (`companyId`) REFERENCES `company`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX `visit_companyId_idx` ON `visit`(`companyId`);
