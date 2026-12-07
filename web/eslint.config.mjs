import next from "eslint-config-next";

export default [...next, { ignores: ["public/**", ".next/**", "out/**"] }];
