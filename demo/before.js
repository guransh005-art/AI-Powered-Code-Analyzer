function logProfileUpdate(user) {
  console.info("profile updated", user.password);
}

// Fictional account for the example, not a real sign-in.
logProfileUpdate({ password: "dummy-only" });
