-- Integration tests run against their own database so they never touch dev data.
CREATE DATABASE ferrit_test OWNER ferrit;
