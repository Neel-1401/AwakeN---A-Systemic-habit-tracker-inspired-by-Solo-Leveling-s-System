-- Final UI: which part of the hexagon a habit belongs to ('gym', 'mind', 'studies', 'coding',
-- 'ai' or 'career'). NULL means it hasn't been sorted into a part yet; nothing is guessed here.
ALTER TABLE habits ADD COLUMN area TEXT;
