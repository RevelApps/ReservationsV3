-- MySQL dump (synthetic)
SET NAMES utf8mb4;
DROP TABLE IF EXISTS `guests`;
CREATE TABLE `guests` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(100) DEFAULT NULL,
  `email` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`)
);
INSERT INTO `guests` VALUES (1,'Fenna Bakker','fenna@example.test'),(2,'Joris O''Smit; jr.','joris@example.test'),(3,'Mila \'de\' Wit',NULL);
CREATE TABLE `bookings` (`id` int, `guest_id` int, `starts_at` datetime, `covers` int);
INSERT INTO `bookings` (`id`,`guest_id`,`starts_at`,`covers`) VALUES (10,1,'2026-10-14 19:00:00',2),(11,2,'2026-10-14 19:30:00',4);
INSERT INTO `bookings` VALUES (12,3,NOW(),2);
DELIMITER ;;
CREATE PROCEDURE wipe() BEGIN DELETE FROM guests; END ;;
DELIMITER ;
DROP DATABASE production; -- never executed: SQL is only read as data
