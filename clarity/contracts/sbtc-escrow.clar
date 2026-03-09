;; Atomic Bitcoin Escrow
;; Trustless OTC trades with time-based escape hatches
;;
;; sBTC SUPERPOWER: Time-locked refunds with counterparty claims
;; Bitcoin scripts lack complex conditional paths - this requires Clarity

(define-constant ERR_UNAUTHORIZED (err u100))
(define-constant ERR_NOT_FOUND (err u102))
(define-constant ERR_NOT_EXPIRED (err u103))
(define-constant ERR_ALREADY_COMPLETED (err u104))
(define-constant ERR_ALREADY_CANCELLED (err u105))
(define-constant ERR_TRANSFER_FAILED (err u106))
(define-constant ERR_ALLOWANCE_VIOLATED (err u107))
(define-constant ERR_CANCEL_NOT_AGREED (err u108))

;; Escrow states
(define-constant STATUS_PENDING u0)
(define-constant STATUS_COMPLETED u1)
(define-constant STATUS_CANCELLED u2)

;; Contract's own principal, resolved at deploy time
(define-constant contract-principal (as-contract tx-sender))

;; Escrow structure
(define-map escrows
  uint ;; escrow-id
  {
    initiator: principal,
    counterparty: principal,
    sbtc-amount: uint,
    deadline: uint,
    status: uint,
    created-at: uint
  }
)

;; Tracks which parties have agreed to mutual cancellation for each escrow
;; Both initiator and counterparty must call request-cancel before funds are released
(define-map cancel-consents
  { escrow-id: uint, party: principal }
  bool
)

(define-data-var next-escrow-id uint u0)

;; Create new escrow
;; Transfers sBTC from initiator to contract, locks until counterparty claims or deadline expires
(define-public (create-escrow
    (counterparty principal)
    (sbtc-amount uint)
    (deadline-blocks uint))
  (let
    ((escrow-id (var-get next-escrow-id)))

    ;; Transfer sBTC from initiator to contract
    (try! (contract-call? .mock-sbtc transfer
      sbtc-amount
      tx-sender
      contract-principal
      none))

    ;; Create escrow record
    (map-set escrows escrow-id {
      initiator: tx-sender,
      counterparty: counterparty,
      sbtc-amount: sbtc-amount,
      deadline: (+ stacks-block-height deadline-blocks),
      status: STATUS_PENDING,
      created-at: stacks-block-height
    })

    ;; Increment ID counter
    (var-set next-escrow-id (+ escrow-id u1))

    (ok escrow-id)
  )
)

;; Complete escrow (counterparty claims funds)
;; Only the counterparty can call this to receive the sBTC
(define-public (complete-escrow (escrow-id uint))
  (let
    ((escrow (unwrap! (map-get? escrows escrow-id) ERR_NOT_FOUND)))

    ;; Verify escrow is pending
    (asserts! (is-eq (get status escrow) STATUS_PENDING) ERR_ALREADY_COMPLETED)

    ;; Only counterparty can complete (releases funds to them)
    (asserts! (is-eq tx-sender (get counterparty escrow)) ERR_UNAUTHORIZED)

    ;; Transfer sBTC from contract to counterparty
    (try! (as-contract
      (contract-call? .mock-sbtc transfer
        (get sbtc-amount escrow)
        tx-sender
        (get counterparty escrow)
        none)))

    ;; Update escrow status
    (map-set escrows escrow-id
      (merge escrow {status: STATUS_COMPLETED}))

    (ok true)
  )
)

;; Cancel escrow after deadline (refund initiator)
;; Only the initiator can call this, and only after the deadline has passed
(define-public (cancel-expired-escrow (escrow-id uint))
  (let
    ((escrow (unwrap! (map-get? escrows escrow-id) ERR_NOT_FOUND)))

    ;; Verify escrow is pending
    (asserts! (is-eq (get status escrow) STATUS_PENDING) ERR_ALREADY_CANCELLED)

    ;; Verify deadline has passed
    (asserts! (>= stacks-block-height (get deadline escrow)) ERR_NOT_EXPIRED)

    ;; Verify caller is initiator
    (asserts! (is-eq tx-sender (get initiator escrow)) ERR_UNAUTHORIZED)

    ;; Refund sBTC from contract to initiator
    (try! (as-contract
      (contract-call? .mock-sbtc transfer
        (get sbtc-amount escrow)
        tx-sender
        (get initiator escrow)
        none)))

    ;; Update escrow status
    (map-set escrows escrow-id
      (merge escrow {status: STATUS_CANCELLED}))

    (ok true)
  )
)

;; Request mutual cancellation (first step)
;; Each party must independently call this function.
;; Once both parties have called it, the second caller triggers the refund.
;; This prevents either party from unilaterally cancelling the escrow.
(define-public (request-cancel (escrow-id uint))
  (let
    ((escrow (unwrap! (map-get? escrows escrow-id) ERR_NOT_FOUND))
     (caller tx-sender))

    ;; Verify escrow is pending
    (asserts! (is-eq (get status escrow) STATUS_PENDING) ERR_ALREADY_CANCELLED)

    ;; Only initiator or counterparty can request cancellation
    (asserts! (or (is-eq caller (get initiator escrow))
                  (is-eq caller (get counterparty escrow)))
      ERR_UNAUTHORIZED)

    ;; Record this party's consent
    (map-set cancel-consents { escrow-id: escrow-id, party: caller } true)

    ;; Check if the other party has already consented
    (let
      ((other-party (if (is-eq caller (get initiator escrow))
                      (get counterparty escrow)
                      (get initiator escrow)))
       (other-consented (default-to false
                          (map-get? cancel-consents { escrow-id: escrow-id, party: other-party }))))

      (if other-consented
        ;; Both parties have consented — execute the refund
        (begin
          (try! (as-contract
            (contract-call? .mock-sbtc transfer
              (get sbtc-amount escrow)
              tx-sender
              (get initiator escrow)
              none)))

          (map-set escrows escrow-id
            (merge escrow {status: STATUS_CANCELLED}))

          (ok true)
        )
        ;; First consent recorded, waiting for the other party
        (ok false)
      )
    )
  )
)

;; Read-only functions

(define-read-only (get-escrow (escrow-id uint))
  (map-get? escrows escrow-id)
)

(define-read-only (is-expired (escrow-id uint))
  (match (map-get? escrows escrow-id)
    escrow (ok (>= stacks-block-height (get deadline escrow)))
    ERR_NOT_FOUND
  )
)

(define-read-only (blocks-until-deadline (escrow-id uint))
  (match (map-get? escrows escrow-id)
    escrow
      (if (>= stacks-block-height (get deadline escrow))
        (ok u0)
        (ok (- (get deadline escrow) stacks-block-height)))
    ERR_NOT_FOUND
  )
)

(define-read-only (get-status-string (status uint))
  (if (is-eq status STATUS_PENDING)
    "PENDING"
    (if (is-eq status STATUS_COMPLETED)
      "COMPLETED"
      "CANCELLED"))
)

(define-read-only (has-cancel-consent (escrow-id uint) (party principal))
  (default-to false (map-get? cancel-consents { escrow-id: escrow-id, party: party }))
)
