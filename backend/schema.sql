-- Run against the existing hello_world database.
CREATE TABLE IF NOT EXISTS ops_operation_log (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  session_id VARCHAR(36) NOT NULL,
  file_name VARCHAR(512) NOT NULL,
  action VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL,
  output_path TEXT NULL,
  message TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ops_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
