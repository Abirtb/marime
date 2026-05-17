package com.maritime.platform.auth;

import java.security.SecureRandom;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class AuthService {

    private final SecureRandom secureRandom = new SecureRandom();
    private final Map<String, String> activeTokens = new ConcurrentHashMap<>();
    private final String configuredUsername;
    private final String configuredPassword;

    public AuthService(
            @Value("${maritime.auth.username:admin}") String configuredUsername,
            @Value("${maritime.auth.password:admin123}") String configuredPassword) {
        this.configuredUsername = configuredUsername;
        this.configuredPassword = configuredPassword;
    }

    public Optional<String> login(String username, String password) {
        if (!configuredUsername.equals(username) || !configuredPassword.equals(password)) {
            return Optional.empty();
        }

        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        activeTokens.put(token, username);
        return Optional.of(token);
    }

    public Optional<String> usernameForToken(String token) {
        return Optional.ofNullable(activeTokens.get(token));
    }
}
