document.addEventListener("DOMContentLoaded", async () => {
    const message = document.getElementById("auth-message");

    try {
        await initializeSupabase();
    } catch (error) {
        message.textContent = "Unable to connect to authentication. Check your configuration.";
        console.error(error);
        return;
    }

    const client = window.supabaseClient;
    const loginForm = document.getElementById("login-form");
    const registerForm = document.getElementById("register-form");
    const regionSelect = document.getElementById("region");

    // Populate approved regions from Supabase public.regions
    if (regionSelect) {
        try {
            const { data: regions, error } = await client
                .from("regions")
                .select("name")
                .order("name", { ascending: true });

            if (error) throw error;

            regionSelect.replaceChildren();
            if (!regions || !regions.length) {
                const fallbackOpt = document.createElement("option");
                fallbackOpt.value = "Vidarbha";
                fallbackOpt.textContent = "Vidarbha";
                regionSelect.appendChild(fallbackOpt);
            } else {
                const placeholder = document.createElement("option");
                placeholder.value = "";
                placeholder.disabled = true;
                placeholder.selected = true;
                placeholder.textContent = "-- Choose an approved region --";
                regionSelect.appendChild(placeholder);

                for (const reg of regions) {
                    const opt = document.createElement("option");
                    opt.value = reg.name;
                    opt.textContent = reg.name;
                    regionSelect.appendChild(opt);
                }
            }
        } catch (err) {
            console.error("Failed to load regions:", err);
            regionSelect.replaceChildren();
            const errOpt = document.createElement("option");
            errOpt.value = "";
            errOpt.disabled = true;
            errOpt.selected = true;
            errOpt.textContent = "Could not load regions (refresh page)";
            regionSelect.appendChild(errOpt);
        }
    }

    if (loginForm) {
        loginForm.addEventListener("submit", async (event) => {
            event.preventDefault();

            const button = document.getElementById("login-button");
            button.disabled = true;
            message.textContent = "Signing in...";

            try {
                const { error } = await client.auth.signInWithPassword({
                    email: document.getElementById("email").value.trim(),
                    password: document.getElementById("password").value
                });

                if (error) throw error;

                window.location.href = "/";
            } catch (error) {
                message.textContent = error.message || "Login failed.";
            } finally {
                button.disabled = false;
            }
        });
    }

    if (registerForm) {
        registerForm.addEventListener("submit", async (event) => {
            event.preventDefault();

            const button = document.getElementById("register-button");
            const fullName = (document.getElementById("fullName")?.value || "").trim();
            const region = regionSelect?.value || "";

            if (!region) {
                message.textContent = "Please select an approved region before registering.";
                return;
            }

            button.disabled = true;
            message.textContent = "Creating account...";

            try {
                const { data, error } = await client.auth.signUp({
                    email: document.getElementById("email").value.trim(),
                    password: document.getElementById("password").value,
                    options: {
                        data: {
                            full_name: fullName,
                            region: region
                        }
                    }
                });

                if (error) throw error;

                if (data.session) {
                    message.textContent = "Account created successfully!";
                    window.location.href = "/";
                } else {
                    message.textContent =
                        "Account created. Check your email to confirm your address, then sign in.";
                }
            } catch (error) {
                message.textContent = error.message || "Registration failed.";
            } finally {
                button.disabled = false;
            }
        });
    }
});