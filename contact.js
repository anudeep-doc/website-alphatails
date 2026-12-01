// contact.js - AlphaTails Contact Form & Page Scripts

document.addEventListener('DOMContentLoaded', () => {
    // 1. Mobile Hamburger Menu Toggle
    const mobileMenuBtn = document.getElementById('mobileMenuBtn');
    const mobileNav = document.getElementById('mobileNav');
    const hamburgerIcon = document.getElementById('hamburgerIcon');
    const closeIcon = document.getElementById('closeIcon');

    if (mobileMenuBtn && mobileNav) {
        mobileMenuBtn.addEventListener('click', () => {
            const isOpen = mobileNav.classList.toggle('open');
            mobileMenuBtn.setAttribute('aria-expanded', isOpen);
            if (hamburgerIcon) hamburgerIcon.classList.toggle('hidden', isOpen);
            if (closeIcon) closeIcon.classList.toggle('hidden', !isOpen);
        });
    }

    // Close mobile menu when clicking a link inside it
    const mobileLinks = document.querySelectorAll('#mobileNav a');
    mobileLinks.forEach(link => {
        link.addEventListener('click', () => {
            if (mobileNav && mobileNav.classList.contains('open')) {
                mobileNav.classList.remove('open');
                if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'false');
                if (hamburgerIcon) hamburgerIcon.classList.remove('hidden');
                if (closeIcon) closeIcon.classList.add('hidden');
            }
        });
    });

    // 2. Sync Cart Count Badge from LocalStorage
    const cartCountBadge = document.getElementById('cartCount');
    const savedCartCount = localStorage.getItem('alphatails_cart_count');
    if (cartCountBadge && savedCartCount) {
        cartCountBadge.textContent = savedCartCount;
    }

    // 3. Cart Navigation Button
    const cartNavBtn = document.getElementById('cartNavBtn');
    if (cartNavBtn) {
        cartNavBtn.addEventListener('click', () => {
            window.location.href = '/shop';
        });
    }

    // 4. Contact Form Submission Listener
    const contactForm = document.getElementById('contactForm');
    if (contactForm) {
        contactForm.addEventListener('submit', submitContactForm);
    }
});

// Handle Contact Form Submission
async function submitContactForm(event) {
    event.preventDefault();

    const form = document.getElementById('contactForm');
    const submitBtn = form.querySelector('button[type="submit"]');
    const originalBtnText = submitBtn.innerHTML;

    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i> Sending...';
    submitBtn.disabled = true;

    const fullName = document.getElementById('contactName').value.trim();
    const phone = document.getElementById('contactPhone').value.trim();
    const email = document.getElementById('contactEmail').value.trim();
    const subject = document.getElementById('contactSubject').value;
    const message = document.getElementById('contactMessage').value.trim();
    const formData = new FormData(form);

    try {
        // 1. Save to Supabase contact table if available
        if (typeof _supabase !== 'undefined') {
            const payload = {
                full_name: fullName,
                phone: phone,
                email: email,
                subject: subject,
                message: message,
                status: 'Unread'
            };
            let { error: sbError } = await _supabase
                .from('contact_enquiries')
                .insert([payload]);

            if (sbError) {
                const fallback = await _supabase
                    .from('contact_inquiries')
                    .insert([payload]);
                if (fallback.error) {
                    console.warn('Supabase contact notice:', sbError.message, fallback.error.message);
                }
            }
        }

        // 2. Also send via Formspree
        const response = await fetch('https://formspree.io/f/xnpdpvba', {
            method: 'POST',
            body: formData,
            headers: { 'Accept': 'application/json' }
        });

        if (response.ok) {
            showToast('Thank you! Your message has been sent. We will get back to you shortly.');
            form.reset();
        } else {
            showToast('Thank you! Your message has been received. Our team will reach out shortly.');
            form.reset();
        }
    } catch (error) {
        showToast('Unable to send your message right now. Please check your internet connection or call us directly.');
    } finally {
        submitBtn.innerHTML = originalBtnText;
        submitBtn.disabled = false;
    }
}

// Toast Notification Helper
function showToast(message) {
    const toast = document.getElementById('toastBanner');
    const toastMsg = document.getElementById('toastMessage');
    if (toast && toastMsg) {
        toastMsg.textContent = message;
        toast.classList.remove('hidden');
        toast.classList.add('flex');

        setTimeout(() => {
            toast.classList.remove('flex');
            toast.classList.add('hidden');
        }, 5000);
    } else {
        alert(message);
    }
}
