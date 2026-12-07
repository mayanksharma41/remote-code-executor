CREATE TYPE "ProblemDifficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');
CREATE TYPE "ProblemTopic" AS ENUM ('ARRAYS', 'STRINGS', 'SEARCHING', 'SORTING', 'MATHEMATICS', 'HASHING', 'STACKS', 'PREFIX_SUMS');

ALTER TABLE "Problem"
    ADD COLUMN "difficulty" "ProblemDifficulty",
    ADD COLUMN "topics" "ProblemTopic"[] DEFAULT ARRAY[]::"ProblemTopic"[];

UPDATE "Problem" SET "difficulty" = 'EASY', "topics" = ARRAY['ARRAYS', 'HASHING']::"ProblemTopic"[]
WHERE "id" = 'two-sum';

UPDATE "Problem" SET "difficulty" = 'EASY', "topics" = ARRAY['ARRAYS']::"ProblemTopic"[]
WHERE "id" = 'maximum-of-an-array';
