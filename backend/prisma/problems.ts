import type { ProblemDifficulty, ProblemTopic } from "../generated/prisma/enums";

type SeedProblem = {
  id: string;
  title: string;
  difficulty: ProblemDifficulty;
  topics: ProblemTopic[];
  statement: string[];
  cases: { name: string; input: string; output: string; public?: true }[];
};

export const problems: SeedProblem[] = [
  {
    id: "two-sum",
    title: "Two Sum",
    difficulty: "EASY",
    topics: ["ARRAYS", "HASHING"],
    statement: [
      "Given an array and a target, print the zero-based indices of the two distinct elements whose sum equals the target. Print the smaller index first. Exactly one pair exists.",
      "The first line contains n (2 ≤ n ≤ 10,000). The second line contains n integers. The third line contains the target. Values and the target are between −10⁹ and 10⁹.",
    ],
    cases: [
      { name: "example", input: "4\n2 7 11 15\n9\n", output: "0 1", public: true },
      { name: "later-pair", input: "3\n3 2 4\n6\n", output: "1 2" },
      { name: "duplicates", input: "2\n-3 -3\n-6\n", output: "0 1" },
    ],
  },
  {
    id: "maximum-of-an-array",
    title: "Maximum of an Array",
    difficulty: "EASY",
    topics: ["ARRAYS"],
    statement: [
      "Given a non-empty array of integers, print its largest element.",
      "The first line contains an integer n (1 ≤ n ≤ 1000). The second line contains n space-separated integers, each between −10⁹ and 10⁹ inclusive.",
      "Print a single integer: the largest element.",
    ],
    cases: [
      { name: "example", input: "5\n4 1 9 2 3\n", output: "9", public: true },
      { name: "negative", input: "4\n-12 -5 -8 -20\n", output: "-5" },
      { name: "single", input: "1\n-1000000000\n", output: "-1000000000" },
      { name: "ties", input: "4\n1000000000 0 -3 1000000000\n", output: "1000000000" },
    ],
  },
  {
    id: "count-vowels",
    title: "Count Vowels",
    difficulty: "EASY",
    topics: ["STRINGS"],
    statement: [
      "Read one line of 1 to 10,000 characters containing English letters and spaces. Count the occurrences of A, E, I, O, and U, ignoring case.",
      "Print a single integer: the total number of vowels.",
    ],
    cases: [
      { name: "example", input: "hello world\n", output: "3", public: true },
      { name: "none", input: "rhythm myths\n", output: "0" },
      { name: "all", input: "aeiouaeiou\n", output: "10" },
      { name: "mixed-case", input: "AEioU xYz\n", output: "5" },
      { name: "spaces", input: "   \n", output: "0" },
    ],
  },
  {
    id: "balanced-brackets",
    title: "Balanced Brackets",
    difficulty: "MEDIUM",
    topics: ["STRINGS", "STACKS"],
    statement: [
      "Read a single line of 1 to 10,000 characters. Each character is one of ( ) [ ] { }.",
      "A line is balanced if every opening bracket is closed by the same type, in reverse order of opening. Print YES if the line is balanced, or NO otherwise.",
    ],
    cases: [
      { name: "example", input: "([]){}\n", output: "YES", public: true },
      { name: "crossed", input: "([)]\n", output: "NO" },
      { name: "closing-first", input: ")(\n", output: "NO" },
      { name: "unclosed", input: "{[]\n", output: "NO" },
      { name: "nested", input: "{[()()]}\n", output: "YES" },
    ],
  },
  {
    id: "first-occurrence",
    title: "First Occurrence",
    difficulty: "EASY",
    topics: ["ARRAYS", "SEARCHING"],
    statement: [
      "Given an array sorted in nondecreasing order, print the zero-based index of the first occurrence of a target value. Print −1 if it does not occur.",
      "The first line contains n (1 ≤ n ≤ 100,000). The second line contains n space-separated integers. The third line contains the target. All values and the target are between −10⁹ and 10⁹.",
    ],
    cases: [
      { name: "example", input: "5\n1 3 5 7 9\n5\n", output: "2", public: true },
      { name: "duplicates", input: "7\n-4 -2 -2 -2 0 5 5\n-2\n", output: "1" },
      { name: "absent", input: "3\n1 4 8\n6\n", output: "-1" },
      { name: "first", input: "3\n-8 -8 4\n-8\n", output: "0" },
      { name: "last", input: "3\n2 5 11\n11\n", output: "2" },
    ],
  },
  {
    id: "range-sum-queries",
    title: "Range Sum Queries",
    difficulty: "MEDIUM",
    topics: ["ARRAYS", "MATHEMATICS", "PREFIX_SUMS"],
    statement: [
      "Given an array, answer queries that ask for the sum from index l through index r, inclusive. Indices are one-based.",
      "The first line contains n and q (1 ≤ n ≤ 20,000, 1 ≤ q ≤ 4,000). The second line contains n integers between −10⁹ and 10⁹. Each of the next q lines contains l and r (1 ≤ l ≤ r ≤ n).",
      "Print one sum per query, in order, on separate lines. A sum can exceed the range of a signed 32-bit integer.",
    ],
    cases: [
      { name: "example", input: "5 2\n2 3 5 7 11\n1 3\n2 4\n", output: "10\n15", public: true },
      { name: "endpoints", input: "4 3\n8 1 4 6\n1 1\n4 4\n1 4\n", output: "8\n6\n19" },
      { name: "negatives", input: "5 3\n-4 -2 7 -3 0\n1 2\n2 4\n4 5\n", output: "-6\n2\n-3" },
      { name: "single", input: "1 2\n-8\n1 1\n1 1\n", output: "-8\n-8" },
      { name: "wide-sum", input: "4 2\n1000000000 1000000000 1000000000 1000000000\n1 4\n2 4\n", output: "4000000000\n3000000000" },
      {
        name: "many-queries",
        input: "20000 4000\n" + Array(20000).fill(1).join(" ") + "\n" + "1 20000\n".repeat(4000),
        output: Array(4000).fill(20000).join("\n"),
      },
    ],
  },
];
