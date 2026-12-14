-- SQLite doesn't index the child side of a foreign key, so these lookups (a chat's messages,
-- the chat list, an explorer's newer version) and every cascade or SET NULL scanned the table.
CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);
CREATE INDEX idx_asides_source_thread ON asides(source_thread_id);
CREATE INDEX idx_asides_notebook ON asides(notebook_id);
CREATE INDEX idx_explorers_replaces ON explorers(replaces);
CREATE INDEX idx_explorers_notebook ON explorers(notebook_id, created_at);
CREATE INDEX idx_reading_progress_notebook ON reading_progress(notebook_id);
CREATE INDEX idx_study_log_thread ON study_log(thread_id);
CREATE INDEX idx_study_log_source ON study_log(source_id);
CREATE INDEX idx_podcasts_thread ON podcasts(thread_id);
CREATE INDEX idx_section_recalls_thread ON section_recalls(thread_id);
CREATE INDEX idx_section_recalls_notebook ON section_recalls(notebook_id);
CREATE INDEX idx_agent_file_reads_source ON agent_file_reads(source_id);
